# -*- coding: utf-8 -*-
"""Baut den Architektur-Atlas: docs/architecture/ssc-architecture-v3.drawio

Aufruf (mit dem System-Python; Homebrew-Python hat ein defektes pyexpat):
    /usr/bin/python3 docs/architecture/build.py [--partial]

Vorher bei Bedarf das Datenmodell neu ableiten:
    /usr/bin/python3 docs/data-model/build_schema.py
"""
import importlib
import sys
import xml.etree.ElementTree as E
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE / 'pages'))

# Reihenfolge = Seitenreihenfolge im Atlas
MODULES = [
    'page01_overview', 'page02_network', 'page03_login', 'page04_mcp', 'page05_release',
    'page06_open_app', 'page07_roles', 'page08_lifecycle', 'page09_logging', 'erd_model',
    'page13_proposal', 'page14_costs', 'page15_pricing', 'page16_app_gateway',
    'page17_rfs_matrix', 'page18_positioning', 'page19_plans', 'page20_plan_costs',
    'page21_railpack_build', 'page22_fast_deploy',
]
EXPECTED_PAGES = 22
OUTPUT = HERE / 'ssc-architecture-v3.drawio'


def unique_ids(diagram):
    """draw.io verlangt je Seite eindeutige Zellen-IDs."""
    seen = set()
    for cell in diagram.iter('mxCell'):
        ident = cell.get('id')
        if ident in seen:
            raise ValueError('doppelte ID %s auf Seite %s' % (ident, diagram.get('name')))
        seen.add(ident)


def main():
    partial = '--partial' in sys.argv
    pages = []
    for name in MODULES:
        try:
            module = importlib.import_module(name)
        except ModuleNotFoundError as error:
            if partial and error.name == name:
                print('übersprungen (noch nicht vorhanden):', name)
                continue
            raise
        built = module.build()
        pages.extend(built if isinstance(built, list) else [built])

    if not partial and len(pages) != EXPECTED_PAGES:
        sys.exit('%d Seiten statt %d' % (len(pages), EXPECTED_PAGES))

    mxfile = E.Element('mxfile', host='app.diagrams.net', version='26.0.0')
    for page in pages:
        page.finish()
        unique_ids(page.diagram)
        mxfile.append(page.diagram)
    E.ElementTree(mxfile).write(OUTPUT, encoding='utf-8', xml_declaration=True)
    print('%d Seiten -> %s' % (len(pages), OUTPUT.relative_to(HERE.parent.parent)))


if __name__ == '__main__':
    main()
