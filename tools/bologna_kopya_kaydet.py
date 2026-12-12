"""
Bologna anlık görüntüsü kaydedici.

Üniversitenin Bologna sunucusu (bologna.selcuk.edu.tr) yurt dışındaki / bulut barındırma IP adreslerinden gelen
bağlantıları reddedebilir. Bu betik Türkiye'deki bir bilgisayarda çalıştırılır; Teknoloji Fakültesi bölümlerinin
müfredat ve ders ayrıntı sayfalarını, API'nin BolognaSnapshotHandler sınıfıyla aynı dosya adlarıyla kaydeder
(dosya adı = SHA-256(yol+sorgu) ilk 32 hex + ".html").

Kullanım:
    python tools/bologna_kopya_kaydet.py <cikti_klasoru> [program_slug ...]

Slug verilmezse SDS.API/Services/TechnologyFaculty.cs içindeki bölümler kullanılır.
Çıktı klasörü sunucuya yüklenir ve Bologna:SnapshotPath ile gösterilir. API önce canlı Bologna'yı dener;
bağlantı kurulamazsa kaydedilmiş kopyayı kullanır ve kaynağı "kaydedilmiş kopya, <tarih>" olarak bildirir.
"""
import hashlib,re,sys,os,requests,concurrent.futures as cf
DEFAULT_SLUGS=['teknoloji-bilgisayar_muhendisligi-bilgisayar_muhendisligi-lisans', 'teknoloji-elektrik_elektronik_muhendisligi-elektrik_elektronik_muhendisligi-lisans', 'teknoloji-makine_muhendisligi-makine_muhendisligi-lisans', 'teknoloji-mekatronik_muhendisligi-mekatronik_muhendisligi-lisans', 'teknoloji-metalurji_ve_malzeme_muhendisligi-metalurji_ve_malzeme_muhendisligi-lisans']
B='https://bologna.selcuk.edu.tr'; OUT=sys.argv[1]; slugs=sys.argv[2:] or DEFAULT_SLUGS
os.makedirs(OUT,exist_ok=True)
H={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36','Accept-Language':'tr-TR,tr;q=0.9','Accept':'text/html,application/xhtml+xml,*/*;q=0.8'}
def key(pq): return hashlib.sha256(pq.encode()).hexdigest()[:32]+'.html'
def get(pq):
    for _ in range(3):
        try:
            r=requests.get(B+pq,headers=H,timeout=60)
            if r.ok:
                open(os.path.join(OUT,key(pq)),'wb').write(r.content); return r.content
        except Exception as e: pass
    print('BASARISIZ',pq); return None
for slug in slugs:
    html=get(f'/tr/Dersler/{slug}')
    if not html: continue
    ids=sorted(set(re.findall(r'(?:sDgetir|IDersAyrinti|id=)\s*\(?[\'"]?(\d{3,9})',html.decode('utf-8','ignore'),re.I)))
    with cf.ThreadPoolExecutor(6) as ex: res=list(ex.map(lambda i:get(f'/Home/IDersAyrinti?id={i}&lang=tr&programId={slug}'),ids))
    print(slug, 'ders sayfasi', len(ids), 'basarili', sum(1 for x in res if x))
