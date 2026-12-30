"""Web textures from Poly Haven CC0 sources. From app/: python tools/cellar/surface_textures.py <sources> public/tex
<sources> holds the JPG maps diff, nor_gl and arm of dark_wood (1k), white_sandstone_blocks_02 (1k) and large_floor_tiles_02 (2k),
as downloaded from https://polyhaven.com/a/<name>, e.g. dark_wood_diff_1k.jpg.
wall: as is. wood: walnut grade. floor and vault: stones cut from the photos and laid again. picture: painted landscape."""
import sys, os, random
import cv2, numpy as np
src, dst = sys.argv[1:3]; os.makedirs(dst, exist_ok=True)
rd = lambda n: cv2.imread(f"{src}/{n}.jpg").astype("float32")/255
def wr(n, im, q=82, size=None):                              # size: (width, height) when the full detail does not show
    if size: im = cv2.resize(im, size, interpolation=cv2.INTER_AREA)
    cv2.imwrite(f"{dst}/{n}.webp", (np.clip(im,0,1)*255+.5).astype("uint8"), [cv2.IMWRITE_WEBP_QUALITY, q])

HALF = (512, 512)
for k, m in (("c","diff"),("n","nor_gl"),("r","arm")): wr("wall_"+k, rd(f"white_sandstone_blocks_02_{m}_1k"), 84, HALF if k == "r" else None)

d = rd("dark_wood_diff_1k"); g = cv2.cvtColor(d, cv2.COLOR_BGR2GRAY); g = (g-g.mean())/g.std()
wr("wood_c", np.clip(.30+.042*g, .08, .6)[...,None]*np.array([.62,.80,1.10], "float32"))   # BGR walnut
wr("wood_n", rd("dark_wood_nor_gl_1k"), 88, HALF); wr("wood_r", rd("dark_wood_arm_1k"), 82, HALF)

rng = random.Random(11); N = 16; S = 1024                    # 16 cells of 12.5 cm
def layout():
    G = -np.ones((N,N), int); st = []
    for y in range(N):
        for x in range(N):
            if G[y,x] >= 0: continue
            opts = [(w,h) for w in (3,4,5,6,7) for h in (3,4,5) if .7 < w/h < 2.4 and all(G[(y+j)%N,(x+i)%N] < 0 for j in range(h) for i in range(w))]
            if not opts: return None
            w,h = rng.choice(opts)
            for j in range(h):
                for i in range(w): G[(y+j)%N,(x+i)%N] = len(st)
            st.append((x,y,w,h))
    return st
st = None
while st is None: st = layout()
C, Nn, R = rd("large_floor_tiles_02_diff_2k"), rd("large_floor_tiles_02_nor_gl_2k"), rd("large_floor_tiles_02_arm_2k")
oc = np.ones((S,S,3),"float32")*np.array([.27,.32,.36]); on = np.ones((S,S,3),"float32")*np.array([1,.5,.5]); orr = np.ones((S,S,3),"float32")*np.array([0,.95,.6])
P, U = S//N, C.shape[0]//3; H = np.zeros((S,S),"float32")
for x,y,w,h in st:
    pw, ph = w*P, h*P; k = max(1, max(pw,ph)/(U-70)); cw, ch = int(pw/k), int(ph/k)
    tx, ty = rng.randrange(3)*U, rng.randrange(3)*U
    ox, oy = tx+35+rng.randrange(max(1,U-70-cw+1)), ty+35+rng.randrange(max(1,U-70-ch+1))
    cut = lambda A: cv2.resize(A[oy:oy+ch, ox:ox+cw], (pw,ph), interpolation=cv2.INTER_CUBIC)
    c, n, r = cut(C), cut(Nn), cut(R)
    c = (c-c.mean((0,1)))*1.25+c.mean((0,1)); lum = c.mean()
    t = rng.uniform(.33,.47); warm = rng.uniform(.0,1)
    c = c/lum*t*(np.array([.90,.98,1.08])*(1-warm)+np.array([.80,.96,1.16])*warm)
    yy, xx = np.mgrid[0:ph,0:pw]; e = np.minimum(np.minimum(xx,pw-1-xx), np.minimum(yy,ph-1-yy)).astype("float32")
    j = cv2.GaussianBlur(np.random.default_rng(x*31+y).normal(size=(ph,pw)).astype("float32"),(0,0),9)*22   # worn edges
    a = np.clip((e+j-3.5)/2.5,0,1)[...,None]; hgt = np.clip((e+j-2)/9,0,1)
    ix, iy = np.meshgrid((x*P+np.arange(pw))%S, (y*P+np.arange(ph))%S)
    oc[iy,ix] = oc[iy,ix]*(1-a)+c*a*(.8+.2*np.clip(e/16,0,1))[...,None]; on[iy,ix] = on[iy,ix]*(1-a)+n*a; orr[iy,ix] = orr[iy,ix]*(1-a)+r*a
    H[iy,ix] = np.sqrt(1-(1-hgt)**2)
pad = lambda A: np.pad(A,1,mode="wrap"); h = pad(H)*5
nx, ny = -(h[1:-1,2:]-h[1:-1,:-2])/2, (h[2:,1:-1]-h[:-2,1:-1])/2
v = on[...,::-1]*2-1; v[...,0] += nx; v[...,1] += ny; v /= np.linalg.norm(v,axis=2,keepdims=True)
wr("floor_c", oc, 84); wr("floor_n", (v*.5+.5)[...,::-1], 88, HALF); wr("floor_r", orr, 82, HALF)

# vault: 6 x 3.4 m of long dressed blocks with thin joints, so the ceiling never repeats in a small cellar
BLOCKS = ((10,14,128,36),(148,12,268,34),(100,56,186,84),(204,56,308,84),(324,56,436,86),(58,104,132,130),(134,152,280,186),(300,156,428,186),(108,206,180,240),(196,206,300,240),
          (180,262,252,280),(294,300,396,326),(244,340,340,368),(36,384,160,410),(178,384,294,410),(308,384,406,410),(6,430,130,454),(146,430,248,456),(262,430,356,456))
C, Nn, R = rd("white_sandstone_blocks_02_diff_1k"), rd("white_sandstone_blocks_02_nor_gl_1k"), rd("white_sandstone_blocks_02_arm_1k")
VW, VH = 2048, 1024; rng = random.Random(8); base = np.median(C.reshape(-1,3), 0)
oc = np.ones((VH,VW,3),"float32")*base*.80; on = np.ones((VH,VW,3),"float32")*np.array([1,.5,.5]); orr = np.ones((VH,VW,3),"float32")*np.array([0,.9,.85]); H = np.zeros((VH,VW),"float32")
rows = np.cumsum([0]+[rng.uniform(.8,1.2) for _ in range(19)]); rows = np.round(rows/rows[-1]*VH).astype(int)
for y0,y1 in zip(rows, rows[1:]):
    cuts = [0]
    while cuts[-1] < VW-90: cuts.append(cuts[-1]+rng.randrange(95,215))
    cuts[-1] = VW; shift = rng.randrange(VW)
    for x0,x1 in zip(cuts, cuts[1:]):
        w, h = x1-x0, y1-y0; bx = [2*v for v in rng.choice(BLOCKS)]; fx, fy = rng.random()<.5, rng.random()<.5
        def cut(A, sign=False):
            q = cv2.resize(A[bx[1]:bx[3], bx[0]:bx[2]], (w,h), interpolation=cv2.INTER_CUBIC)
            if fx: q = q[:,::-1].copy()
            if fy: q = q[::-1].copy()
            if sign and fx: q[...,2] = 1-q[...,2]
            if sign and fy: q[...,1] = 1-q[...,1]
            return q
        c, n, r = cut(C), cut(Nn, True), cut(R); n[...,1:] += .5-n[...,1:].mean((0,1)); c = c/c.mean((0,1))*base*(1+(c.mean((0,1))/base-1)*.5)*rng.uniform(.88,1.08)
        yy, xx = np.mgrid[0:h,0:w]; e = np.minimum(np.minimum(xx,w-1-xx)*1.1, np.minimum(yy,h-1-yy)).astype("float32")
        e += cv2.GaussianBlur(np.random.default_rng(x0*7+y0).normal(size=(h,w)).astype("float32"),(0,0),4)*4
        a = np.clip((e-.6)/2,0,1)[...,None]; ix, iy = np.meshgrid((x0+shift+np.arange(w))%VW, np.arange(y0,y1))
        oc[iy,ix] = oc[iy,ix]*(1-a)+c*a; on[iy,ix] = on[iy,ix]*(1-a)+n*a; orr[iy,ix] = orr[iy,ix]*(1-a)+r*a; H[iy,ix] = np.clip(e/5,0,1)
wear = cv2.GaussianBlur(np.random.default_rng(5).normal(size=(VH,VW)).astype("float32"),(0,0),60); oc *= (1+wear/wear.std()*.05)[...,None]
h = np.pad(H,1,mode="wrap")*1.6; v = on[...,::-1]*2-1; v[...,0] -= (h[1:-1,2:]-h[1:-1,:-2])/2; v[...,1] += (h[2:,1:-1]-h[:-2,1:-1])/2; v /= np.linalg.norm(v,axis=2,keepdims=True)
wr("vault_c", oc, 78); wr("vault_n", (v*.5+.5)[...,::-1], 86, (1024,512)); wr("vault_r", orr, 80, (512,256))

W, Ht = 384, 256; r = np.random.default_rng(3); im = np.zeros((Ht,W,3),"float32"); yy = np.linspace(0,1,Ht)[:,None,None]
im[:] = np.array([.66,.76,.82])*(1-yy)+np.array([.72,.84,.92])*yy
im += cv2.GaussianBlur(r.normal(size=(Ht,W)).astype("float32"),(0,0),14,sigmaY=5)[...,None]*1.2
for i,(b,col) in enumerate(((.45,(.52,.58,.56)),(.55,(.36,.45,.44)),(.66,(.24,.37,.38)),(.80,(.17,.29,.32)))):
    x = np.arange(W)/W; ln = b+.06*np.sin(x*(4+i*2)+i*2.1)+.025*np.sin(x*(13+i*5)+i)
    m = (np.arange(Ht)[:,None]/Ht > ln[None])[...,None]; im = np.where(m, np.array(col)*(1+.25*(yy-b)), im)
    if i > 0:
        for _ in range(26):
            cx = r.integers(0,W); cy = int(ln[cx]*Ht)+r.integers(-1,8); s = int(3+i*2.2*r.random()+i)
            cv2.ellipse(im,(int(cx),int(cy)),(s,int(s*.8)),0,0,360,[float(q*.62) for q in col],-1,cv2.LINE_AA)
im += cv2.GaussianBlur(r.normal(size=(Ht,W)).astype("float32"),(0,0),1.2)[...,None]*.06
wr("picture", im, 80)
