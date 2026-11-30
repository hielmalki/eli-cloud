# -*- coding: utf-8 -*-
"""Leitet das aktuelle PostgreSQL-Schema aus database/migrations/*.sql ab.

Es liest die Migrationen der Reihe nach und wendet ihre DDL-Befehle auf ein Modell im
Speicher an. Es verbindet sich mit keiner Datenbank. Das Ergebnis steht in
schema.json und relationships.json. Mit --compare-db wird es zusätzlich lesend gegen die
lokale Entwicklungsdatenbank gehalten (nur SELECT auf information_schema).

Aufruf:  /usr/bin/python3 docs/data-model/build_schema.py [--compare-db]
"""
import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).parent
MIGRATIONS = HERE.parent.parent / 'database' / 'migrations'

EXPECTED_TABLES = 19
EXPECTED_FOREIGN_KEYS = 33

KEYWORDS = r'(?:NOT NULL|NULL|DEFAULT|PRIMARY KEY|UNIQUE|REFERENCES|CHECK|CONSTRAINT)'


# ------------------------------------------------------------------ Textwerkzeuge
def strip_noise(sql):
    """Entfernt Kommentare und $$-Blöcke (Funktionen, DO-Blöcke), die kein Schema ändern."""
    sql = re.sub(r'--[^\n]*', '', sql)
    return re.sub(r'\$\$.*?\$\$', ' ', sql, flags=re.S)


def split_statements(sql):
    statements, current, quoted = [], [], False
    for char in sql:
        if char == "'":
            quoted = not quoted
        if char == ';' and not quoted:
            statements.append(''.join(current).strip())
            current = []
        else:
            current.append(char)
    statements.append(''.join(current).strip())
    return [re.sub(r'\s+', ' ', s) for s in statements if s]


def split_top(text):
    """Teilt an Kommas, die nicht in Klammern oder Anführungszeichen stehen."""
    parts, depth, quoted, current = [], 0, False, []
    for char in text:
        if char == "'":
            quoted = not quoted
        if not quoted:
            if char == '(':
                depth += 1
            elif char == ')':
                depth -= 1
            elif char == ',' and depth == 0:
                parts.append(''.join(current).strip())
                current = []
                continue
        current.append(char)
    if ''.join(current).strip():
        parts.append(''.join(current).strip())
    return parts


def balanced(text, start):
    """Gibt den Text in der Klammer zurück, die bei text[start] == '(' beginnt."""
    depth = 0
    for i in range(start, len(text)):
        if text[i] == '(':
            depth += 1
        elif text[i] == ')':
            depth -= 1
            if depth == 0:
                return text[start + 1:i], i
    raise ValueError('Klammer nicht geschlossen: ' + text)


def names(text):
    """'a, b DESC' -> ['a', 'b']"""
    return [re.split(r'\s+', c.strip())[0] for c in text.split(',')]


def clean(text):
    return re.sub(r'\bpublic\.', '', text.replace('IF NOT EXISTS ', ''))


# ------------------------------------------------------------------ Modell
class Schema:
    def __init__(self):
        self.tables = {}
        self.warnings = []

    def table(self, name):
        return self.tables[name]

    def new_table(self, name):
        self.tables[name] = {'columns': [], 'primary_key': [], 'unique': [], 'checks': [],
                             'foreign_keys': [], 'indexes': []}
        return self.tables[name]

    # --- Spalten
    def column(self, table, name):
        return next((c for c in self.table(table)['columns'] if c['name'] == name), None)

    def add_column(self, table, definition):
        match = re.match(r'(\w+)\s+(.*)$', definition)
        name, rest = match.group(1), match.group(2)
        type_match = re.match(r'(.*?)(?=\s+%s\b|$)' % KEYWORDS, rest)
        data_type = type_match.group(1).strip()
        flags = rest[len(type_match.group(0)):].strip()
        column = {'name': name, 'type': data_type, 'nullable': 'NOT NULL' not in flags,
                  'default': None}
        default = re.search(r'DEFAULT\s+(.+?)(?=\s+(?:NOT NULL|NULL|PRIMARY KEY|UNIQUE|'
                            r'REFERENCES|CHECK)\b|$)', flags)
        if default:
            column['default'] = default.group(1)
        t = self.table(table)
        t['columns'].append(column)
        if 'PRIMARY KEY' in flags:
            t['primary_key'] = [name]
            column['nullable'] = False
        if re.search(r'\bUNIQUE\b', flags):
            t['unique'].append({'name': '%s_%s_key' % (table, name), 'columns': [name]})
        reference = re.search(r'REFERENCES (\w+)\s*\((\w+)\)(.*)', flags)
        if reference:
            self.add_fk(table, '%s_%s_fkey' % (table, name), [name], reference.group(1),
                        [reference.group(2)], reference.group(3))
        check = re.search(r'\bCHECK\s*\(', flags)
        if check:
            expr, _ = balanced(flags, check.end() - 1)
            t['checks'].append({'name': '%s_%s_check' % (table, name), 'expression': expr})

    def add_fk(self, table, name, cols, target, target_cols, tail):
        on_delete = re.search(r'ON DELETE (CASCADE|RESTRICT|SET NULL|NO ACTION)', tail or '')
        self.table(table)['foreign_keys'].append({
            'name': name, 'columns': cols, 'target': target, 'target_columns': target_cols,
            'on_delete': on_delete.group(1) if on_delete else 'NO ACTION',
            'deferred': 'DEFERRABLE' in (tail or '')})

    # --- Constraints
    def add_constraint(self, table, name, body):
        t = self.table(table)
        if body.startswith('FOREIGN KEY'):
            m = re.match(r'FOREIGN KEY\s*\(([^)]*)\)\s*REFERENCES (\w+)\s*\(([^)]*)\)(.*)', body)
            self.add_fk(table, name, names(m.group(1)), m.group(2), names(m.group(3)), m.group(4))
        elif body.startswith('UNIQUE'):
            cols, _ = balanced(body, body.index('('))
            t['unique'].append({'name': name, 'columns': names(cols)})
        elif body.startswith('CHECK'):
            expr, _ = balanced(body, body.index('('))
            t['checks'].append({'name': name, 'expression': expr})
        elif body.startswith('PRIMARY KEY'):
            cols, _ = balanced(body, body.index('('))
            t['primary_key'] = names(cols)
            for col in t['primary_key']:
                self.column(table, col)['nullable'] = False
        else:
            self.warnings.append('Unbekannte Constraint-Form: %s %s' % (table, body[:60]))

    def drop_constraint(self, table, name):
        t = self.table(table)
        for key in ('unique', 'checks', 'foreign_keys'):
            t[key] = [c for c in t[key] if c['name'] != name]

    def drop_column(self, table, name):
        t = self.table(table)
        t['columns'] = [c for c in t['columns'] if c['name'] != name]
        t['unique'] = [u for u in t['unique'] if name not in u['columns']]
        t['foreign_keys'] = [f for f in t['foreign_keys'] if name not in f['columns']]
        t['primary_key'] = [c for c in t['primary_key'] if c != name]

    def rename_table(self, old, new):
        self.tables[new] = self.tables.pop(old)
        for t in self.tables.values():
            for fk in t['foreign_keys']:
                if fk['target'] == old:
                    fk['target'] = new

    def rename_column(self, table, old, new):
        t = self.table(table)
        self.column(table, old)['name'] = new
        t['primary_key'] = [new if c == old else c for c in t['primary_key']]
        for fk in t['foreign_keys']:
            fk['columns'] = [new if c == old else c for c in fk['columns']]
        for other in self.tables.values():
            for fk in other['foreign_keys']:
                if fk['target'] == table:
                    fk['target_columns'] = [new if c == old else c for c in fk['target_columns']]

    # --- Anweisungen
    def apply(self, statement):
        statement = clean(statement)
        if statement.startswith('CREATE TABLE'):
            self.create_table(statement)
        elif statement.startswith('ALTER TABLE'):
            self.alter_table(statement)
        elif re.match(r'CREATE (UNIQUE )?INDEX', statement):
            self.create_index(statement)

    def create_table(self, statement):
        as_select = re.match(r'CREATE TABLE (\w+) AS SELECT (.*) FROM (\w+)$', statement)
        if as_select:
            name, select, source = as_select.groups()
            self.new_table(name)
            for item in split_top(select):
                alias = re.match(r'(\w+)(?: AS (\w+))?$', item.strip())
                src_col = self.column(source, alias.group(1))
                self.table(name)['columns'].append({
                    'name': alias.group(2) or alias.group(1), 'type': src_col['type'],
                    'nullable': True, 'default': None})
            return
        match = re.match(r'CREATE TABLE (\w+) \((.*)\)$', statement)
        name, body = match.groups()
        self.new_table(name)
        for item in split_top(body):
            head = item.upper()
            if head.startswith('PRIMARY KEY') or head.startswith('CHECK') \
                    or head.startswith('UNIQUE') or head.startswith('FOREIGN KEY'):
                self.add_constraint(name, '%s_%s' % (name, len(self.table(name)['checks'])), item)
            elif head.startswith('CONSTRAINT'):
                cm = re.match(r'CONSTRAINT (\w+) (.*)', item)
                self.add_constraint(name, cm.group(1), cm.group(2))
            else:
                self.add_column(name, item)
        for index, check in enumerate(self.table(name)['checks']):
            if re.match(r'%s_\d+$' % name, check['name']):
                check['name'] = '%s_check%s' % (name, '' if index == 0 else index + 1)

    def alter_table(self, statement):
        match = re.match(r'ALTER TABLE (\w+) (.*)$', statement)
        table, rest = match.groups()
        for clause in split_top(rest):
            self.alter_clause(table, clause)

    def alter_clause(self, table, clause):
        if clause.startswith('ADD COLUMN'):
            self.add_column(table, clause[len('ADD COLUMN '):])
        elif clause.startswith('DROP COLUMN'):
            self.drop_column(table, clause.split()[2])
        elif clause.startswith('ADD CONSTRAINT'):
            cm = re.match(r'ADD CONSTRAINT (\w+) (.*)', clause)
            self.add_constraint(table, cm.group(1), cm.group(2))
        elif clause.startswith('ADD PRIMARY KEY'):
            self.add_constraint(table, table + '_pkey', clause[len('ADD '):])
        elif clause.startswith('DROP CONSTRAINT'):
            self.drop_constraint(table, clause.split()[2])
        elif clause.startswith('ALTER COLUMN'):
            parts = clause.split(' ', 3)
            column = self.column(table, parts[2])
            action = parts[3]
            if action == 'SET NOT NULL':
                column['nullable'] = False
            elif action == 'DROP NOT NULL':
                column['nullable'] = True
            elif action.startswith('SET DEFAULT'):
                column['default'] = action[len('SET DEFAULT '):]
            elif action == 'DROP DEFAULT':
                column['default'] = None
        elif clause.startswith('RENAME TO'):
            self.rename_table(table, clause.split()[2])
        elif clause.startswith('RENAME COLUMN'):
            _, _, old, _, new = clause.split()
            self.rename_column(table, old, new)
        # ENABLE/DISABLE TRIGGER u. ä. ändern das Schema nicht.

    def create_index(self, statement):
        match = re.match(r'CREATE (UNIQUE )?INDEX (?:(\w+) )?ON (\w+)\s*\((.*?)\)(?: WHERE (.*))?$',
                         statement)
        unique, name, table, cols, where = match.groups()
        self.table(table)['indexes'].append({
            'name': name or '%s_%s_idx' % (table, '_'.join(names(cols))),
            'columns': names(cols), 'unique': bool(unique), 'where': where})


# ------------------------------------------------------------------ Aufbau
def build():
    schema = Schema()
    files = sorted(MIGRATIONS.glob('*.sql'))
    for path in files:
        for statement in split_statements(strip_noise(path.read_text(encoding='utf-8'))):
            schema.apply(statement)
    return schema, files


def relationships(schema):
    out = []
    for table, t in schema.tables.items():
        for fk in t['foreign_keys']:
            out.append({'id': fk['name'], 'table': table, 'local': fk['columns'],
                        'target': fk['target'], 'remote': fk['target_columns'],
                        'on_delete': fk['on_delete'], 'deferred': fk['deferred']})
    return out


def verify(schema, relations):
    problems = []
    if len(schema.tables) != EXPECTED_TABLES:
        problems.append('%d Tabellen statt %d' % (len(schema.tables), EXPECTED_TABLES))
    if len(relations) != EXPECTED_FOREIGN_KEYS:
        problems.append('%d Fremdschlüssel statt %d' % (len(relations), EXPECTED_FOREIGN_KEYS))
    for r in relations:
        if r['target'] not in schema.tables:
            problems.append('FK %s zeigt auf fehlende Tabelle %s' % (r['id'], r['target']))
    if 'workspace_id' in [c['name'] for c in schema.tables['projects']['columns']]:
        problems.append('projects.workspace_id hätte durch Migration 002 entfallen müssen')
    problems += schema.warnings
    return problems


SHORT = {'timestamp with time zone': 'timestamptz', 'integer': 'integer', 'character varying': 'varchar'}


def compare_db(schema):
    """Nur lesend: vergleicht Tabellen und Spalten mit der lokalen Entwicklungsdatenbank."""
    query = ("SELECT table_name, column_name, data_type FROM information_schema.columns "
             "WHERE table_schema='public' ORDER BY 1, ordinal_position")
    result = subprocess.run(
        ['/opt/homebrew/opt/postgresql@16/bin/psql', '-h', '127.0.0.1', '-p', '5432',
         '-U', 'ssc_dev', '-d', 'small_software_cloud_dev', '-At', '-F', '|', '-c', query],
        capture_output=True, text=True, timeout=20)
    if result.returncode != 0:
        print('Vergleich übersprungen:', result.stderr.strip()[:200])
        return
    db = {}
    for line in result.stdout.splitlines():
        table, column, data_type = line.split('|')
        db.setdefault(table, {})[column] = SHORT.get(data_type, data_type)
    ours = {t: {c['name']: c['type'] for c in v['columns']} for t, v in schema.tables.items()}
    print('Lokale DB hat %d Tabellen, die Migrationen ergeben %d.' % (len(db), len(ours)))
    for table in sorted(db):
        if table not in ours:
            print('  nur in der DB:', table)
            continue
        extra = set(db[table]) - set(ours[table])
        missing = set(ours[table]) - set(db[table])
        mismatch = [c for c in db[table] if c in ours[table] and
                    db[table][c] != SHORT.get(ours[table][c], ours[table][c])]
        if extra or missing or mismatch:
            print('  %s: nur DB=%s, nur Migration=%s, Typ=%s' % (
                table, sorted(extra), sorted(missing), mismatch))
    print('  noch nicht in der lokalen DB (Migration neuer):', sorted(set(ours) - set(db)))


def main():
    schema, files = build()
    relations = relationships(schema)
    problems = verify(schema, relations)
    if problems:
        print('FEHLER im abgeleiteten Schema:')
        for problem in problems:
            print('  -', problem)
        sys.exit(1)
    document = {'source': 'database/migrations/*.sql',
                'migrations': [f.stem for f in files], 'tables': schema.tables}
    (HERE / 'schema.json').write_text(json.dumps(document, indent=1, ensure_ascii=False) + '\n',
                                      encoding='utf-8')
    (HERE / 'relationships.json').write_text(json.dumps(relations, indent=1) + '\n', encoding='utf-8')
    print('%d Migrationen -> %d Tabellen, %d Fremdschlüssel.' % (
        len(files), len(schema.tables), len(relations)))
    if '--compare-db' in sys.argv:
        compare_db(schema)


if __name__ == '__main__':
    main()
