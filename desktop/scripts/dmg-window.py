"""Makes assets/dmg.DS_Store: how the .dmg's window looks (its size, and where the icons sit).

Finder keeps that in a .DS_Store file. It is made once and committed, so building the .dmg needs
neither Python nor a Finder to script. Only to change the layout:
    pip install ds_store==1.3.1 && python3 desktop/scripts/dmg-window.py
"""
import os

from ds_store import DSStore

ASSETS = os.path.join(os.path.dirname(__file__), '..', 'assets')

with DSStore.open(os.path.join(ASSETS, 'dmg.DS_Store'), 'w+') as d:
    d['.']['vSrn'] = ('long', 1)
    d['.']['bwsp'] = {
        'WindowBounds': '{{200, 200}, {600, 420}}',
        'ShowSidebar': False,
        'ShowStatusBar': False,
        'ShowTabView': False,
        'ShowToolbar': False,
        'ShowPathbar': False,
        'ContainerShowSidebar': False,
        'SidebarWidth': 0,
    }
    d['.']['icvp'] = {
        'viewOptionsVersion': 1,
        'arrangeBy': 'none',
        'backgroundType': 0,
        'iconSize': 112.0,
        'textSize': 13.0,
        'gridSpacing': 100.0,
        'gridOffsetX': 0.0,
        'gridOffsetY': 0.0,
        'labelOnBottom': True,
        'showIconPreview': True,
        'showItemInfo': False,
    }
    d['Masna.app']['Iloc'] = (160, 130)
    d['Applications']['Iloc'] = (440, 130)
    d['If macOS blocks Masna.txt']['Iloc'] = (300, 300)
