# -*- coding: utf-8 -*-
"""Gemeinsame Bausteine für die erzeugten draw.io-Seiten."""
import xml.etree.ElementTree as E
import math

TEXT = 'text;html=0;whiteSpace=wrap;align=left;verticalAlign=middle;'
BOX = 'rounded=1;whiteSpace=wrap;html=0;fillColor=#eef2ff;strokeColor=#64748b;fontSize=16;'
EDGE = ('edgeStyle=orthogonalEdgeStyle;rounded=0;html=0;endArrow=block;fontSize=13;'
        'labelBackgroundColor=#ffffff;strokeColor=#475569;')


class Page:
    def __init__(self, ident, name, width=1800):
        self.width = width
        self.diagram = E.Element('diagram', id=ident, name=name)
        self.model = E.SubElement(self.diagram, 'mxGraphModel', page='1',
                                  pageWidth=str(width), pageHeight='1000',
                                  grid='0', background='#ffffff')
        self.root = E.SubElement(self.model, 'root')
        E.SubElement(self.root, 'mxCell', id='0')
        E.SubElement(self.root, 'mxCell', id='1', attrib={'parent': '0'})
        self.n = 0

    def box(self, value, x, y, w, h, style=BOX):
        self.n += 1
        ident = 'v%d' % self.n
        cell = E.SubElement(self.root, 'mxCell', id=ident, value=value, style=style,
                            vertex='1', attrib={'parent': '1'})
        E.SubElement(cell, 'mxGeometry', x=str(x), y=str(y), width=str(w), height=str(h),
                     attrib={'as': 'geometry'})
        return ident

    def edge(self, source, target, label='', extra=''):
        self.n += 1
        cell = E.SubElement(self.root, 'mxCell', id='e%d' % self.n, value=label,
                            source=source, target=target, edge='1',
                            attrib={'parent': '1'}, style=EDGE + extra)
        E.SubElement(cell, 'mxGeometry', relative='1', attrib={'as': 'geometry'})

    def service(self, label, icon, x, y, color='#ED7100', label_w=220, label_h=70, above=False):
        """AWS-Icon mit Beschriftung. above=True setzt den Text über das Icon, damit Kanten, die
        unten wegführen, nicht durch die Beschriftung laufen."""
        ident = self.box('', x, y, 70, 70,
                         'shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.%s;'
                         'fillColor=%s;strokeColor=none;' % (icon, color))
        label_y = y - label_h - 6 if above else y + 76
        self.box(label, x + 35 - label_w // 2, label_y, label_w, label_h,
                 TEXT + 'align=center;fontSize=15;fontStyle=1;' + ('verticalAlign=bottom;' if above else ''))
        return ident

    def band(self, title, x, y, w, h, fill, stroke):
        return self.box(title, x, y, w, h,
                        'rounded=0;fillColor=%s;strokeColor=%s;verticalAlign=top;align=left;'
                        'spacing=12;fontSize=17;fontStyle=1;' % (fill, stroke))

    def heading(self, value, x, y, w, size=24):
        return self.box(value, x, y, w, 45, TEXT + 'fontSize=%d;fontStyle=1;' % size)

    def paragraph(self, title, body, x, y, w, chars_per_line=162):
        """Überschrift plus umbrechender Fließtext. Gibt das neue y zurück."""
        self.box(title, x, y, w, 32, TEXT + 'fontSize=19;fontStyle=1;fontColor=#1e293b;')
        y += 36
        height = max(1, math.ceil(len(body) / chars_per_line)) * 23 + 12
        self.box(body, x, y, w, height, TEXT + 'fontSize=16;verticalAlign=top;')
        return y + height + 26

    def table(self, x, y, label_w, col_w, columns, rows, row_h=30, font=13):
        """columns: Spaltenköpfe. rows: (Art, Beschriftung, Werte)."""
        head = ('rounded=0;whiteSpace=wrap;html=0;fillColor=#1e293b;strokeColor=#1e293b;'
                'fontColor=#ffffff;fontSize=%d;fontStyle=1;' % font)
        self.box('', x, y, label_w, row_h, head)
        for i, column in enumerate(columns):
            self.box(column, x + label_w + i * col_w, y, col_w, row_h,
                     head + 'align=center;')
        y += row_h

        fills = {
            'group': ('#cbd5e1', '#1e293b', 1, 'left'),
            'normal': ('#ffffff', '#94a3b8', 0, 'right'),
            'sum': ('#f1f5f9', '#94a3b8', 1, 'right'),
            'profit': ('#ecfdf5', '#10b981', 1, 'right'),
        }
        for kind, label, values in rows:
            fill, stroke, bold, align = fills[kind]
            style = ('rounded=0;whiteSpace=wrap;html=0;fillColor=%s;strokeColor=%s;'
                     'fontSize=%d;fontStyle=%d;align=left;spacing=8;' % (fill, stroke, font, bold))
            self.box(label, x, y, label_w, row_h, style)
            for i, value in enumerate(values):
                cell_style = style.replace('align=left', 'align=' + align)
                if kind == 'profit' and isinstance(value, str) and value.startswith('-'):
                    cell_style = cell_style.replace('#ecfdf5', '#fef2f2').replace('#10b981', '#dc2626')
                self.box(value, x + label_w + i * col_w, y, col_w, row_h, cell_style)
            y += row_h
        return y

    def line(self, x1, y1, x2, y2, label='', dash=False):
        """Freie Linie mit festen Endpunkten (Sequenzdiagramme)."""
        self.n += 1
        cell = E.SubElement(self.root, 'mxCell', id='e%d' % self.n, value=label, edge='1',
                            attrib={'parent': '1'},
                            style='html=0;endArrow=%s;dashed=%d;fontSize=14;'
                                  'labelBackgroundColor=#ffffff;strokeColor=#475569;'
                                  % ('none' if dash else 'block', int(dash)))
        geometry = E.SubElement(cell, 'mxGeometry', relative='1', attrib={'as': 'geometry'})
        E.SubElement(geometry, 'mxPoint', x=str(x1), y=str(y1), attrib={'as': 'sourcePoint'})
        E.SubElement(geometry, 'mxPoint', x=str(x2), y=str(y2), attrib={'as': 'targetPoint'})

    def sequence(self, actors, messages, y_top=150, step=62):
        """Sequenzdiagramm. messages: (von, nach, Text); von == nach ist ein Selbstaufruf.
        Gibt das y unter der letzten Nachricht zurück."""
        left, right = 130, self.width - 130
        xs = [left + i * (right - left) / (len(actors) - 1) for i in range(len(actors))]
        bottom = y_top + 85 + len(messages) * step
        for x, name in zip(xs, actors):
            self.box(name, int(x) - 90, y_top, 180, 65,
                     'rounded=0;fillColor=#eef2ff;strokeColor=#64748b;whiteSpace=wrap;'
                     'fontSize=15;html=0;')
            self.line(int(x), y_top + 65, int(x), bottom, dash=True)
        for i, (a, b, text) in enumerate(messages):
            y = y_top + 110 + i * step
            label = '%d. %s' % (i + 1, text)
            if a == b:
                x = int(xs[a])
                self.line(x, y, x + 110, y, label)
                self.line(x + 110, y, x + 110, y + 24, dash=True)
                self.line(x + 110, y + 24, x, y + 24)
            else:
                self.line(int(xs[a]), y, int(xs[b]), y, label)
        return bottom + 20

    def notes(self, y, shows, learn, questions, x=40, w=None):
        """Textteil unter dem Diagramm: Beschreibung, Lernliste, Gegencheck.
        learn: Liste von (Thema, Warum, Wo im Repo). Gibt das neue y zurück."""
        w = w or (int(self.width) - 2 * x)
        chars = int((w - 40) / 9.6)

        def height(text):
            lines = sum(max(1, math.ceil(len(part) / chars)) for part in text.split('\n'))
            return lines * 23 + 30

        def block(title, body, fill, stroke, y):
            self.box(title, x, y, w, 44,
                     'rounded=0;whiteSpace=wrap;html=0;fillColor=%s;strokeColor=%s;'
                     'fontSize=19;fontStyle=1;align=left;spacing=2;spacingLeft=14;'
                     % (stroke, stroke) + 'fontColor=#ffffff;')
            h = height(body)
            self.box(body, x, y + 44, w, h,
                     'rounded=0;whiteSpace=wrap;html=0;fillColor=%s;strokeColor=%s;'
                     'fontSize=16;align=left;verticalAlign=top;spacing=14;' % (fill, stroke))
            return y + 44 + h + 24

        y = block('Was dieses Diagramm zeigt', shows, '#eff6ff', '#2563eb', y)
        learn_text = '\n\n'.join('· %s\n   Warum: %s\n   Im Repo: %s' % item for item in learn)
        y = block('Das solltest du dafür selbst lernen', learn_text, '#fffbeb', '#b45309', y)
        check_text = 'Du hast diese Seite verstanden, wenn du diese Fragen beantworten kannst:\n\n' + \
            '\n\n'.join('%d. %s' % (i + 1, q) for i, q in enumerate(questions))
        return block('Gegencheck', check_text, '#f0fdf4', '#15803d', y)

    @classmethod
    def from_xml(cls, xml, ident, name, width=1800):
        """Übernimmt eine vorhandene draw.io-Seite unverändert und erlaubt, Text anzuhängen."""
        page = cls.__new__(cls)
        page.width = width
        page.diagram = E.fromstring(xml)
        page.diagram.set('id', ident)
        page.diagram.set('name', name)
        page.model = page.diagram.find('mxGraphModel')
        page.root = page.model.find('root')
        page.n = 10000
        return page

    @staticmethod
    def count_lines(text, chars):
        return sum(max(1, math.ceil(len(part) / chars)) for part in text.split('\n'))

    def cards(self, y, items, x=40, col_w=850, gap=20):
        """Zwei Spalten mit Schritt-Karten. items: (Titel, Kontext + Beispiel in Code-Schrift,
        Erklärung in normaler Schrift). Gibt das neue y zurück."""
        for start in range(0, len(items), 2):
            row = items[start:start + 2]
            heights = []
            for title, code, text in row:
                code_h = self.count_lines(code, int((col_w - 28) / 8.2)) * 19 + 24
                text_h = self.count_lines(text, int((col_w - 28) / 8.4)) * 22 + 24
                heights.append((code_h, text_h))
            code_max = max(h[0] for h in heights)
            text_max = max(h[1] for h in heights)
            for col, (title, code, text) in enumerate(row):
                cx = x + col * (col_w + gap)
                self.box(title, cx, y, col_w, 42,
                         'rounded=0;whiteSpace=wrap;html=0;fillColor=#dbeafe;strokeColor=#94a3b8;'
                         'align=left;spacing=2;spacingLeft=14;fontSize=18;fontStyle=1;')
                self.box(code, cx, y + 42, col_w, code_max,
                         'rounded=0;whiteSpace=wrap;html=0;fillColor=#f1f5f9;strokeColor=#94a3b8;'
                         'align=left;verticalAlign=top;spacing=12;fontSize=13;fontFamily=Courier New;')
                self.box(text, cx, y + 42 + code_max, col_w, text_max,
                         'rounded=0;whiteSpace=wrap;html=0;fillColor=#ffffff;strokeColor=#94a3b8;'
                         'align=left;verticalAlign=top;spacing=12;fontSize=16;')
            y += 42 + code_max + text_max + 24
        return y

    def grid(self, y, cols, rows, x=40, font=14, fill_for=None):
        """Einfache Tabelle. cols: [(Titel, Breite)]; rows: Liste von Textzeilen.
        fill_for(zeile, spalte, text) darf eine Hintergrundfarbe liefern. Gibt das neue y zurück."""
        cx = x
        for title, width in cols:
            self.box(title, cx, y, width, 36,
                     'rounded=0;fillColor=#1e293b;strokeColor=#1e293b;fontColor=#ffffff;'
                     'fontSize=%d;fontStyle=1;align=left;spacing=2;spacingLeft=10;' % font)
            cx += width
        y += 36
        for r, row in enumerate(rows):
            lines = max(self.count_lines(text, int((width - 20) / (font * 0.56)))
                        for (title, width), text in zip(cols, row))
            height = lines * int(font * 1.35) + 18
            cx = x
            for c, ((title, width), text) in enumerate(zip(cols, row)):
                fill = (fill_for(r, c, text) if fill_for else None) or '#ffffff'
                self.box(text, cx, y, width, height,
                         'rounded=0;whiteSpace=wrap;html=0;fillColor=%s;strokeColor=#94a3b8;'
                         'fontSize=%d;align=left;verticalAlign=middle;spacing=4;spacingLeft=10;'
                         % (fill, font))
                cx += width
            y += height
        return y

    def bottom(self):
        """Unterkante des tiefsten Elements."""
        ends = [float(c.find('mxGeometry').get('y')) + float(c.find('mxGeometry').get('height'))
                for c in self.root.iter('mxCell')
                if c.find('mxGeometry') is not None and c.find('mxGeometry').get('y') is not None
                and c.find('mxGeometry').get('height') is not None]
        return int(max(ends))

    def finish(self, bottom_margin=60):
        heights = []
        for cell in self.root.iter('mxCell'):
            geometry = cell.find('mxGeometry')
            if geometry is not None and geometry.get('y') is not None:
                heights.append(float(geometry.get('y')) + float(geometry.get('height')))
        self.model.set('pageHeight', str(int(max(heights) + bottom_margin)))
        return E.tostring(self.diagram, encoding='unicode')
