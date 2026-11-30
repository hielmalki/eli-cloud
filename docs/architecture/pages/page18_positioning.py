# -*- coding: utf-8 -*-
"""Seite 18 · Inhalt unverändert aus pages/page18_positioning.xml (Recherche und Vorschlag vom 25.11.2026)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page


def build():
    xml = (Path(__file__).parent / 'page18_positioning.xml').read_text(encoding='utf-8')
    return Page.from_xml(xml, 'p18', '18 · Abgrenzung und Kaufargument', 1800)
