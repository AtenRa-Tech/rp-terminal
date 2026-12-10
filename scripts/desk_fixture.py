#!/usr/bin/env python3
"""Build the post room's sample fixture (desk/cards.json + desk/img/) from Crypto News GOD's sample-card JSON.

Post text, figures, sources, QC and flags are copied byte for byte; nothing is rewritten. The additions are:
  refill.sample / sample_band / sample_banner   preview wording shown in the app (data driven, no wording in index.html)
  story.held / hold_reason                      the held card stays off the Post tab (override HOLD below)
  card images                                   1080x1350 renders copied from IMG_DIR; the 390x488 feed previews are made here
The source JSON is never modified. The source's top-level `order` and `held_off_post_tab` keys are dropped: the app sorts
by topic (LINK, BTC, macro, rest), then score, then recency, and hides cards by their own `held` field.
Renders come from /workspace/review/chart-export/render-desk-1210.mjs (every string from visual.image_text, series from data files).
Usage: python3 scripts/desk_fixture.py [SRC_JSON] [IMG_DIR]
"""
import json, sys, os, hashlib
from PIL import Image
SRC = sys.argv[1] if len(sys.argv) > 1 else '/workspace/review/RP_Wire_Sample_Cards_2026-12-10.json'
IMG = sys.argv[2] if len(sys.argv) > 2 else '/workspace/post-scope/render1210'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'desk')
# supervisor ruling, 10 Dec: the 2-year yield card stays off the Post tab for now
HOLD = {'macro-fed-hike-2y-gap-20261209': 'awaiting CPI refresh and number check'}
BAND = 'Preview · 10 Dec data · not final'
BANNER = ('Preview, 10 Dec data, not final. CRYPTO GOD is still checking the numbers (the Fed hike, the OKX open interest, '
          'the GLNK and CLNK assets, the ETF streak). The 2-year yield card is held off this tab until the CPI print (13:30 UTC) is in.')
src_raw = open(SRC, 'rb').read()
ref = json.loads(src_raw)
for k in ('order', 'held_off_post_tab'):
    ref.pop(k, None)
imgdir = os.path.join(OUT, 'img')
os.makedirs(imgdir, exist_ok=True)
for f in os.listdir(imgdir):
    if f.endswith('.png'):
        os.remove(os.path.join(imgdir, f))
for sid, st in ref['stories'].items():
    v = st.setdefault('visual', {})
    big = os.path.basename(v['img'])
    p = os.path.join(IMG, big)
    if not os.path.exists(p):
        sys.exit('missing render ' + p + ' (run render-desk-1210.mjs)')
    im = Image.open(p).convert('RGB')
    assert im.size == (1080, 1350), (big, im.size)
    im.save(os.path.join(imgdir, big), optimize=True)
    im.resize((390, 488), Image.LANCZOS).save(os.path.join(imgdir, os.path.basename(v['img_sm'])), optimize=True)
    v['download'] = 'rptime-' + big
    if st['key'] in HOLD:
        st['held'] = True
        st['hold_reason'] = HOLD[st['key']]
    else:
        st.pop('held', None)
        st.pop('hold_reason', None)
ref['sample'] = True
ref['sample_band'] = BAND
ref['sample_banner'] = BANNER
ref.pop('sample_note', None)
out = {'schema': 'rp-wire-desk/1',
       'note': 'Post room fixture: the five RP WIRE sample cards (Crypto News GOD, 10 Dec 2026). Not live data; kept outside data/.',
       'source': {'file': os.path.basename(SRC), 'sha256': hashlib.sha256(src_raw).hexdigest()},
       'refills': [ref]}
with open(os.path.join(OUT, 'cards.json'), 'w') as fh:
    json.dump(out, fh, ensure_ascii=False, indent=1)
    fh.write('\n')
print('wrote desk/cards.json with', len(ref['stories']), 'stories')
