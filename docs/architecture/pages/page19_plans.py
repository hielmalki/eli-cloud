# -*- coding: utf-8 -*-
"""Seite 19 · Inhalt unverändert aus pages/page19_plans.xml (Recherche und Vorschlag vom 25.11.2026)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page


def build():
    xml = (Path(__file__).parent / 'page19_plans.xml').read_text(encoding='utf-8')
    return Page.from_xml(xml, 'p19', '19 · Tarife: Free, Pro und Enterprise', 1800)
