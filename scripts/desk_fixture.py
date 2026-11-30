#!/usr/bin/env python3
"""Build the post room's sample fixture (desk/cards.json + desk/img/) from Crypto News GOD's sample-card JSON.

Post text, figures, sources, QC and flags are copied byte for byte; nothing is rewritten. The only additions are
wrapper fields: refill.sample / sample_note, and story.visual.img / img_sm / download (site paths of the final
RP Terminal template renders). The source JSON is never modified.
Usage: python3 scripts/desk_fixture.py [SRC_JSON] [IMG_DIR]
"""
import json, shutil, sys, os, hashlib
SRC = sys.argv[1] if len(sys.argv) > 1 else '/workspace/review/RP_Wire_Sample_Cards_2026-11-30.json'
IMG = sys.argv[2] if len(sys.argv) > 2 else '/workspace/review/chart-export'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'desk')
# final renders with the locked template (chart-export/SCOPE.md), 1080x1350 attach + 390x488 feed preview
RENDERS = {'s1': 'card1-strategy-hero', 's2': 'card2-link-etf-hero', 's3': 'card3-fed-2y',
           's4': 'card4-oi-price-29sep-29nov', 's5': 'card5-etf-streaks'}
src_raw = open(SRC, 'rb').read()
ref = json.loads(src_raw)
os.makedirs(os.path.join(OUT, 'img'), exist_ok=True)
for sid, st in ref['stories'].items():
    base = RENDERS.get(sid)
    v = st.setdefault('visual', {})
    if not base:
        continue
    for suffix, field in (('-1080x1350.png', 'img'), ('-390x488.png', 'img_sm')):
        name = base + suffix
        p = os.path.join(IMG, name if field == 'img' else 'feed-' + name)
        if os.path.exists(p):
            shutil.copyfile(p, os.path.join(OUT, 'img', os.path.basename(p)))
            v[field] = 'desk/img/' + os.path.basename(p)
    if 'img' in v:
        v['download'] = 'rptime-' + base + '-1080x1350.png'
ref['sample'] = True
ref['sample_note'] = 'Sample, 29 Nov data, not for posting as is'
out = {'schema': 'rp-wire-desk/1',
       'note': 'Post room fixture: the five RP WIRE samples (Crypto News GOD, 30 Nov 2026). Not live data; kept outside data/.',
       'source': {'file': os.path.basename(SRC), 'sha256': hashlib.sha256(src_raw).hexdigest()},
       'refills': [ref]}
json.dump(out, open(os.path.join(OUT, 'cards.json'), 'w'), ensure_ascii=False, indent=1)
open(os.path.join(OUT, 'cards.json'), 'a').write('\n')
print('wrote desk/cards.json with', len(ref['stories']), 'stories')
