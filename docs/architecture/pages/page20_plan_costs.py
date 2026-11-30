# -*- coding: utf-8 -*-
"""Seite 20 · Inhalt unverändert aus pages/page20_plan_costs.xml (Recherche und Vorschlag vom 25.11.2026)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page


def build():
    xml = (Path(__file__).parent / 'page20_plan_costs.xml').read_text(encoding='utf-8')
    return Page.from_xml(xml, 'p20', '20 · Kosten je Tarif und Schutz gegen Mehrkosten', 1800)
