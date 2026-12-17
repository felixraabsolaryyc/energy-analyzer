"""Rebuild index.html from the original page, replacing each inline <script> body with src/<name>.js.
Usage: python3 build.py [out.html]   (default: dist/index.html)"""
import re, sys, os
NAMES=['tariff_data','core','engines_fortis_epcor_atco','hardware','strategy_v2','kit','ui','assessments','bills_screening','drive_bills','utilitynet','rate_ref','preassess_outputs','auth_forms','reports','more_wsps']
here=os.path.dirname(os.path.abspath(__file__))
h=open(os.path.join(here,'index.html'),encoding='utf-8').read()
parts=list(re.finditer(r'(<script[^>]*>)(.*?)(</script>)',h,re.S))
assert len(parts)==len(NAMES)
out=[];pos=0
for m,n in zip(parts,NAMES):
    out.append(h[pos:m.start(2)]); out.append(open(os.path.join(here,'src',n+'.js'),encoding='utf-8').read()); pos=m.end(2)
out.append(h[pos:])
dst=sys.argv[1] if len(sys.argv)>1 else os.path.join(here,'dist','index.html')
os.makedirs(os.path.dirname(dst),exist_ok=True)
page=''.join(out)
# Privacy guard: only synthetic demo data may be built into the page.
priv=os.path.join(here,'private'); bad=[]
def lines(f):
    f=os.path.join(priv,f); return [l.strip() for l in open(f,encoding='utf-8') if l.strip() and not l.startswith('#')] if os.path.exists(f) else []
for m in lines('markers.txt'):                      # identifiers from real files (site IDs, file names): never allowed
    if m in page: bad.append(f'real-file identifier "{m}"')
for n in lines('names.txt'):                        # real customer names: never allowed (case codes like "case R1" instead)
    if n.lower() in page.lower(): bad.append(f'customer name "{n}" ({page.lower().count(n.lower())} mentions)')
if re.search(r'\b\d{10,},\d*,H[HUIDT],', page): bad.append('an AUC Rule 010 HUF record')
if bad: sys.exit('REFUSED to build: the page would contain ' + '; '.join(bad))
open(dst,'w',encoding='utf-8').write(page); print('wrote',dst)
