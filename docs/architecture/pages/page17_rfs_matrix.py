# -*- coding: utf-8 -*-
"""Seite 17 · Inhalt unverändert aus pages/page17_rfs_matrix.xml (Recherche und Vorschlag vom 25.11.2026)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page


def build():
    xml = (Path(__file__).parent / 'page17_rfs_matrix.xml').read_text(encoding='utf-8')
    return Page.from_xml(xml, 'p17', '17 · RFS-Matrix: Was Vercel, Replit, Lovable, Railway, Netlify und Cloudflare schon lösen', 1800)
