"""Builds the modular cellar and bakes its light. Metres, Z up, corridor along +Y.
blender -b --factory-startup -P tools/cellar/build_cellar.py -- <out_dir> <samples> [scale=1] [pieces=all]
Draft: samples 8, scale 0.5. pieces: comma list of bay_shell,bay_furniture,end,entry,env; glb only exports.
Pieces: entry (y<0), bay (0..2, repeatable), end (arch and back room)."""
import bpy, sys, math, os, json, random
from mathutils import Vector, Matrix

args = sys.argv[sys.argv.index("--") + 1:]
out, samples = args[:2]; scale = float(args[2]) if len(args) > 2 else 1
ALL = "bay_shell,bay_furniture,end,entry,env,glb"; pieces = (args[3] if len(args) > 3 else ALL).split(",")
assert set(pieces) <= set(ALL.split(",")), pieces
out = os.path.abspath(out); samples = int(samples)
os.makedirs(out, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene

W, BAY, SPRING, RISE = 1.35, 2.0, 2.25, 0.78   # half width, bay length, vault springing and rise
RACK = 0.36
WARM = (1.0, 0.77, 0.55)
ALBEDO = dict(wall=(.55,.47,.37), vault=(.55,.47,.37), floor=(.19,.175,.16), wood=(.13,.085,.06), led=(1,.8,.55),
    crate=(.42,.28,.16), picture=(.3,.3,.22), pot=(.10,.085,.07), leaf=(.06,.09,.035))
MATS = {}
for n, c in ALBEDO.items():
    m = bpy.data.materials.new(n); m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*c, 1); p.inputs["Roughness"].default_value = .8
    MATS[n] = m
NAMES = list(MATS)

class Mesh:
    def __init__(s, bay=False): s.bay = bay; s.v, s.f, s.uv, s.m, s.smooth = [], [], [], [], []
    def quad(s, pts, uvs, mat, smooth=False):
        b = len(s.v); s.v += pts; s.f.append((b, b+1, b+2, b+3)); s.uv += uvs
        s.m.append(NAMES.index(mat)); s.smooth.append(smooth)
    def box(s, a, b, mat="wood"):
        """Grain (U) follows the longest side; offset per box so boards differ."""
        d = [b[i]-a[i] for i in range(3)]; L = d.index(max(d)); off = (sum(a)*3.7) % 1
        for ax in range(3):
            u, w = [i for i in range(3) if i != ax]
            if w == L: u, w = w, u
            for side in (0, 1):
                e = b[ax] if side else a[ax]                 # never seen: against wall, floor or next bay
                if (ax == 0 and abs(e) >= W-1e-6) or (ax == 2 and e <= 0) or (s.bay and ax == 1 and (e <= 0 or e >= BAY)): continue
                pts = []
                for cu, cw in ((0,0),(1,0),(1,1),(0,1)):
                    p = [0,0,0]; p[ax] = b[ax] if side else a[ax]
                    p[u] = b[u] if cu else a[u]; p[w] = b[w] if cw else a[w]; pts.append(tuple(p))
                n = (Vector(pts[1])-Vector(pts[0])).cross(Vector(pts[2])-Vector(pts[0]))
                if (n[ax] > 0) != bool(side): pts.reverse()
                s.quad(pts, [(p[u]+off, p[w]+off) for p in pts], mat)
    def lathe(s, c, prof, mat, N=20):
        for (r0,z0),(r1,z1) in zip(prof, prof[1:]):
            for i in range(N):
                a, b = 2*math.pi*i/N, 2*math.pi*(i+1)/N
                q = lambda r,z,t: (c[0]+r*math.cos(t), c[1]+r*math.sin(t), c[2]+z)
                s.quad([q(r0,z0,a),q(r0,z0,b),q(r1,z1,b),q(r1,z1,a)], [(i/N,z0),((i+1)/N,z0),((i+1)/N,z1),(i/N,z1)], mat, True)
    def object(s, name, light=None):
        me = bpy.data.meshes.new(name); me.from_pydata(s.v, [], s.f)
        for n in NAMES: me.materials.append(MATS[n])
        uv = me.uv_layers.new(name="UVMap"); me.uv_layers.new(name="Light")
        for i, c in enumerate(s.uv): uv.data[i].uv = c
        for p, m, sm in zip(me.polygons, s.m, s.smooth): p.material_index = m; p.use_smooth = sm
        o = bpy.data.objects.new(name, me); S.collection.objects.link(o)
        bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); bpy.context.view_layer.objects.active = o
        me.uv_layers["Light"].active = True
        if light:
            lu = me.uv_layers["Light"]
            for i, c in enumerate(light): lu.data[i].uv = c
            return o
        bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.remove_doubles(threshold=1e-5)
        bpy.ops.uv.smart_project(angle_limit=math.radians(50), island_margin=.003, area_weight=0)
        bpy.ops.uv.select_all(action="SELECT"); bpy.ops.uv.pack_islands(rotate=True, margin=.003)
        bpy.ops.object.mode_set(mode="OBJECT")
        return o

def arch(t, w=W, spring=SPRING, rise=RISE):
    a = math.pi*t; return (-w*math.cos(a), spring + rise*math.sin(a))

def shell(m, y0, y1, w=W):
    m.quad([(-w,y0,0),(w,y0,0),(w,y1,0),(-w,y1,0)], [(-w,y0),(w,y0),(w,y1),(-w,y1)], "floor")
    m.quad([(-w,y1,0),(-w,y1,SPRING),(-w,y0,SPRING),(-w,y0,0)], [(y1,0),(y1,SPRING),(y0,SPRING),(y0,0)], "wall")
    m.quad([(w,y0,0),(w,y0,SPRING),(w,y1,SPRING),(w,y1,0)], [(y0,0),(y0,SPRING),(y1,SPRING),(y1,0)], "wall")
    N = 24; s = 0
    for i in range(N):
        (xa,za),(xb,zb) = arch(i/N, w), arch((i+1)/N, w); d = math.hypot(xb-xa, zb-za)
        m.quad([(xa,y0,za),(xa,y1,za),(xb,y1,zb),(xb,y0,zb)],
               [(y0,SPRING+s),(y1,SPRING+s),(y1,SPRING+s+d),(y0,SPRING+s+d)], "vault", True); s += d

def area(name, loc, sx, sy, power, direction):
    l = bpy.data.lights.new(name, "AREA"); l.shape = "RECTANGLE"; l.size = sx; l.size_y = sy
    l.energy = power; l.color = WARM
    o = bpy.data.objects.new(name, l); o.location = loc
    z = -Vector(direction).normalized(); x = Vector((0,1,0)).cross(z).normalized()   # size_y runs along the corridor
    o.rotation_euler = Matrix((x, z.cross(x), z)).transposed().to_euler(); S.collection.objects.link(o)
    o.visible_camera = False; return o

SOCKETS = {"wine": [], "spirit": []}
COLS, ROWS, PITCH = 5, 10, .172
def crate(m, x0, x1, y0, y1, z0, h):                        # planked wine box, long side to the aisle
    n = 3; g = .004
    for k in range(n): m.box((x1-.012, y0, z0+k*h/n+g), (x1, y1, z0+(k+1)*h/n), "crate")
    for y in (y0, y1-.03): m.box((x1, y, z0+g), (x1+.008, y+.03, z0+h), "crate")
    m.box((x0, y0, z0), (x1-.012, y0+.012, z0+h), "crate"); m.box((x0, y1-.012, z0), (x1-.012, y1, z0+h), "crate")
    m.box((x0, y0+.012, z0+h-.05), (x1-.012, y1-.012, z0+h-.04), "crate")
def bay_furniture(m, sockets=False):
    T = .035; x0, x1 = -W, -W+RACK; P = BAY/COLS             # wine side
    m.box((x0,0,0), (x0+.02,BAY,2.2))
    m.box((x0+.02,0,0), (x1-.02,BAY,.06))
    for c in range(COLS+1):
        y = c*P; m.box((x0+.02, max(0,y-T/2), 0), (x1, min(BAY,y+T/2), 2.2))
    for c in range(COLS):
        a, b = c*P+T/2, (c+1)*P-T/2
        m.box((x0+.02,a,.43), (x1-.004,b,.46))
        if c in (0, 1, 3): crate(m, x0+.05, x1-(.05,.03,0,.06)[c], a+.012, b-.014, .06, (.20,.29,0,.24)[c])
        else: m.box((x1-.03,a,.06), (x1-.012,b,.43))
        for r in range(ROWS):
            z = .46+r*PITCH
            if r: m.box((x0+.02,a,z-.018), (x1-.004,b,z))
            if sockets: SOCKETS["wine"].append([round(x1-.075,4), round((a+b)/2,4), round(z,4)])
    m.box((x0,0,2.2), (x1+.03,BAY,2.25)); m.box((x1,0,2.165), (x1+.015,BAY,2.2))   # cornice
    x0, x1 = W-RACK, W                                      # spirits side
    m.box((x1-.02,0,0), (x1,BAY,2.2))
    for y in (0, 1, 2): m.box((x0, max(0,y-T/2), 0), (x1-.02, min(BAY,y+T/2), 2.2))
    for c in range(2):
        a, b = c+T/2, c+1-T/2
        for k in range(2):
            p, q = a+k*(b-a)/2+.004, a+(k+1)*(b-a)/2-.004    # framed doors
            m.box((x0+.02,p,.08), (x0+.035,q,.74))
            for e in ((p,p+.05,.08,.74),(q-.05,q,.08,.74),(p+.05,q-.05,.08,.14),(p+.05,q-.05,.68,.74)):
                m.box((x0+.004,e[0],e[2]), (x0+.02,e[1],e[3]))
        m.box((x0+.004,a,.0), (x1-.02,b,.08))
        for r in range(3):
            z = .78+r*.47
            m.box((x0-.0,a,z-.035), (x1-.02,b,z))
            m.box((x1-.05,a+.02,z+.415), (x1-.035,b-.02,z+.425), "led")
            if sockets:
                for k in range(3): SOCKETS["spirit"].append([round(x0+.14,4), round(a+(b-a)*(k+.5)/3,4), round(z,4)])
    m.box((x0-.03,0,2.2), (x1,BAY,2.25)); m.box((x0-.015,0,2.165), (x0,BAY,2.2))
    for sx in (-1, 1):                                      # light trough at the springing
        m.box((min(sx*(W-.10),sx*(W-.115)),0,2.25), (max(sx*(W-.10),sx*(W-.115)),BAY,2.31))
        m.box((min(sx*(W-.03),sx*(W-.06)),0,2.255), (max(sx*(W-.03),sx*(W-.06)),BAY,2.265), "led")

def bay_lights(y):
    for sx in (-1, 1):
        area("cove", (sx*(W-.05), y+1, 2.30), .04, BAY, 26, (-sx*.55, 0, 1))
        area("toe", (sx*(W-RACK-.01), y+1, .05), .03, BAY, 2.2, (-sx, 0, -.35))
    for c in range(2):
        for r in range(3): area("shelf", (W-.06, y+c+.5, .78+r*.47+.41), .02, .9, 8.0, (-.45, 0, -1))
    area("fill", (0, y+1, 2.95), .5, 1.0, 13, (0, 0, -1))
    area("rack", (.45, y+1, 2.7), .2, 1.7, 20, (-1, 0, -.75))

# --- pieces
B = 3                                                       # bays in the baking context; the middle one is baked
def piece(name, fn):
    m = Mesh(name.startswith("bay")); fn(m); return m.object(name)
def shell_piece():                                           # unrolled by hand: no seams, light tiles along the corridor
    m = Mesh(True); shell(m, 0, BAY); L = 2*SPRING+sum(math.dist(arch(i/24),arch((i+1)/24)) for i in range(24)); uv = []
    v = lambda y, k: (k*256+.5+y/BAY*255)/512
    for f, mat in zip(m.f, m.m):
        P = [m.v[i] for i in f]
        if mat == NAMES.index("floor"): uv += [(.002+(p[0]+W)/(2*W)*.996, v(p[1],1)) for p in P]
    n = 4; prof = [(-W,0)]+[arch(i/24) for i in range(25)]+[(W,0)]; acc = [0]
    for a, b in zip(prof, prof[1:]): acc.append(acc[-1]+math.dist(a,b))
    look = lambda p: acc[min(range(len(prof)), key=lambda i: math.dist(prof[i], (p[0],p[2])))]/L
    for f, mat in zip(m.f, m.m):
        if mat != NAMES.index("floor"): uv += [(.002+look(m.v[i])*.996, v(m.v[i][1],0)) for i in f]
    return m.object("bay_shell", uv)
bay_shell = shell_piece()
bay_furn = piece("bay_furniture", lambda m: bay_furniture(m, True))
for k in (-1, 1):
    for o in (bay_shell, bay_furn):
        d = bpy.data.objects.new(o.name+str(k), o.data); d.location.y = k*BAY; S.collection.objects.link(d)
def arch_wall(m, y, R=.74, H=1.35, thick=.35):
    N = 24
    def hole(i):
        if i == 0: return (-R, 0)
        if i == N+2: return (R, 0)
        a = math.pi*(i-1)/N; return (-R*math.cos(a), H+R*math.sin(a))
    def outer(i):
        if i == 0: return (-W, 0)
        if i == N+2: return (W, 0)
        return arch((i-1)/N)
    ln = 0; total = 2*H+sum(math.dist(hole(i),hole(i+1)) for i in range(1,N+1))      # courses rise from the floor on both sides
    for i in range(N+2):
        h0,h1,o0,o1 = hole(i),hole(i+1),outer(i),outer(i+1)
        for yy, flip in ((y,False),(y+thick,True)):
            p = [(h0[0],yy,h0[1]),(h1[0],yy,h1[1]),(o1[0],yy,o1[1]),(o0[0],yy,o0[1])]
            if flip: p.reverse()
            m.quad(p, [(q[0],q[2]) for q in p], "wall")
        p = [(h0[0],y,h0[1]),(h1[0],y,h1[1]),(h1[0],y+thick,h1[1]),(h0[0],y+thick,h0[1])]
        a, ln = ln, ln+math.dist(h0,h1); p.reverse(); a, b = (a, ln) if i <= N/2 else (total-a, total-ln)
        m.quad(p, [(thick,a),(thick,b),(0,b),(0,a)], "wall", True)
    m.quad([(-R,y,0),(R,y,0),(R,y+thick,0),(-R,y+thick,0)], [(-R,y),(R,y),(R,y+thick),(-R,y+thick)], "floor")
STONES = [(a/512, b/512, 2-d/512, 2-c/512) for a,b,c,d in ((262,588,298,390),(608,884,298,390),(396,568,406,502),(588,806,408,502),(214,378,406,500),
    (186,394,99,186),(412,638,98,184),(656,900,96,180),(562,788,194,278))]      # single blocks in the 2 m wall photo, from pixels: u0,u1,v0,v1
def arch_trim(m, y, R=.74, H=1.35, d=.035):
    rng = random.Random(5); g = .0005; rings = []
    zs = [0,.3,.62,.93,1.2,H]
    for sx in (-1,1):
        for i,(a,b) in enumerate(zip(zs,zs[1:])):
            w = (.27,.18)[i%2]; rings.append(([(sx*R,a+g),(sx*(R+w),a+g),(sx*(R+w),b-g),(sx*R,b-g)][::sx], 0))
    n = 15
    for i in range(n):
        a, b = math.pi*(i+1)/n-.0005, math.pi*i/n+.0005; w = .22
        rings.append(([(-r*math.cos(t), H+r*math.sin(t)) for r,t in ((R,b),(R,(a+b)/2),(R,a),(R+w,a),(R+w,(a+b)/2),(R+w,b))], math.pi-(a+b)/2))
    for P, turn in rings:                                    # each stone shows one block of the photo, never stretched; voussoirs along their radius
        cx = sum(p[0] for p in P)/len(P); cz = sum(p[1] for p in P)/len(P); c, n_ = math.cos(turn), math.sin(turn)
        loc = lambda x,z: ((x-cx)*c+(z-cz)*n_, (z-cz)*c-(x-cx)*n_)
        eu, ev = (max(abs(loc(*p)[k]) for p in P) for k in (0,1)); u0,u1,v0,v1 = rng.choice(STONES); k = min(1, (u1-u0)/2/eu, (v1-v0)/2/ev)
        um = rng.uniform(u0+eu*k, u1-eu*k); vm = (v0+v1)/2
        def uvf(x, z, deep=0):                               # deep: metres behind the face, folded back into the block
            a, b = loc(x,z); f = 1-deep/math.hypot(a,b); return (um+a*f*k, vm+b*f*k)
        fr = lambda x,z,s=1.: (cx+(x-cx)*s, cz+(z-cz)*s)
        quads = [(0,1,4,5),(1,2,3,4)] if len(P) == 6 else [(0,1,2,3)]
        for q in quads: m.quad([(fr(*P[i],.955)[0],y-d,fr(*P[i],.955)[1]) for i in q], [uvf(*fr(*P[i],.955)) for i in q], "wall")
        for i in range(len(P)):                              # bevel and side
            A, Bq = P[i], P[(i+1)%len(P)]; a1, b1 = fr(*A,.955), fr(*Bq,.955)
            m.quad([(A[0],y-d+.009,A[1]),(Bq[0],y-d+.009,Bq[1]),(b1[0],y-d,b1[1]),(a1[0],y-d,a1[1])], [uvf(*A),uvf(*Bq),uvf(*b1),uvf(*a1)], "wall")
            m.quad([(A[0],y,A[1]),(Bq[0],y,Bq[1]),(Bq[0],y-d+.009,Bq[1]),(A[0],y-d+.009,A[1])], [uvf(*A,d),uvf(*Bq,d),uvf(*Bq),uvf(*A)], "wall")
def end_wall(m, y, flip):
    N = 24; pts = [(-W,0)]+[arch(i/N) for i in range(N+1)]+[(W,0),(-W,0)]
    for i in range(len(pts)-1):
        p = [(0,y,1.2),(pts[i][0],y,pts[i][1]),(pts[i+1][0],y,pts[i+1][1]),(0,y,1.2)]
        a, b, c = p[0], p[1], p[2]; mid = tuple((b[k]+c[k])/2 for k in range(3))
        q = [a,b,mid,c]
        if flip: q.reverse()
        m.quad(q, [(v[0],v[2]) for v in q], "wall")
def end(m):
    y = 0; arch_wall(m, y); arch_trim(m, y); shell(m, .35, 2.6); end_wall(m, 2.6, True)
    m.box((-W,2.22,0), (W,2.6,.04)); m.box((-W,2.56,0), (W,2.6,1.1)); m.box((-W,2.2,1.06), (W,2.6,1.1))
    for i in range(7): x = -W+i*W/3; m.box((max(-W,x-.018),2.22,0), (min(W,x+.018),2.56,1.06))
    for r in range(1,5): m.box((-W,2.22,.04+r*.205-.018), (W,2.56,.04+r*.205))
    m.box((-.42,2.57,1.42), (.42,2.6,2.0)); m.box((-.36,2.565,1.48), (.36,2.572,1.94), "picture")
    m.lathe(POT, [(.0,.0),(.115,.0),(.15,.10),(.17,.30),(.175,.40),(.19,.41),(.19,.44),(.16,.44),(.15,.38),(.0,.38)], "pot")
    m.box((-.5,2.5,1.11), (.5,2.52,1.12), "led")
def entry(m):
    end_wall(m, 0, False)
    for i in range(6): m.box((-.45+i*.15+.002,.0,.0), (-.45+(i+1)*.15-.002,.035,2.02))
    for x in (-.53,.45): m.box((x,0,0), (x+.08,.06,2.1))
    m.box((-.45,0,2.02), (.45,.06,2.1))
    for z in (.3,1.65): m.box((-.45,.035,z), (.45,.055,z+.12))
POT = (-.86, 1.55, 0)
def plant(m):                                                # tree in the back room and a hanging plant over the rack; not lightmapped
    rng = random.Random(4)
    def leaf(p, d, L):
        d = d.normalized(); s = d.cross(Vector((rng.uniform(-1,1),rng.uniform(-1,1),rng.uniform(-.2,1)))).normalized()*L*.24; n = s.cross(d).normalized()*L*.09; p = Vector(p)
        tip, mid = p+d*L-Vector((0,0,L*.12)), p+d*L*.48
        m.quad([tuple(p),tuple(mid+s+n),tuple(tip),tuple(mid)], [(0,0),(1,.5),(0,1),(.5,.5)], "leaf", True)
        m.quad([tuple(p),tuple(mid),tuple(tip),tuple(mid-s+n)], [(0,0),(.5,.5),(0,1),(1,.5)], "leaf", True)
    def twig(a, b, r):
        d = (b-a).normalized(); s = d.orthogonal().normalized(); t = d.cross(s)
        for i in range(3):
            q = lambda o,j,k: tuple(o+(s*math.cos(j*2*math.pi/3)+t*math.sin(j*2*math.pi/3))*k)
            m.quad([q(a,i,r),q(a,i+1,r),q(b,i+1,r*.7),q(b,i,r*.7)], [(0,0),(1,0),(1,1),(0,1)], "pot", True)
    def branch(a, d, L, depth):
        n = 4; p = a
        for i in range(n):
            q = p+d.normalized()*L/n; twig(p, q, .004+.005*depth)
            if depth < 2:
                for _ in range(4): leaf(p.lerp(q, rng.random()), d.normalized()*.5+Vector((rng.uniform(-1,1),rng.uniform(-1,1),rng.uniform(-.4,.9))), rng.uniform(.07,.115))
            d = d.normalized()+Vector((rng.uniform(-.22,.22),rng.uniform(-.22,.22),.06)); p = q
            if depth and i:
                for _ in range(1+(depth == 2)): branch(p, d.normalized()*.7+Vector((rng.uniform(-1,1),rng.uniform(-1,1),rng.uniform(0,.6))), L*.48, depth-1)
    c = Vector(POT)+Vector((0,0,.38)); branch(c, Vector((.06,-.05,1)), .85, 2); branch(c+Vector((.03,0,0)), Vector((.25,-.2,1)), .6, 1)
    for i in range(26):                                      # foliage over the cornice, next to the arch
        a = Vector((-W+.18+rng.uniform(-.06,.12), -.32+rng.uniform(-.18,.18), 2.27)); d = Vector((rng.uniform(.1,1),rng.uniform(-.8,.8),rng.uniform(.1,1.1))); p = a
        for k in range(6):
            q = p+d.normalized()*.055
            if q.x > -W+.12 and math.hypot(q.x/W, (q.z-SPRING)/RISE) < .93:
                twig(p, q, .003)
                for _ in range(2): leaf(q, d+Vector((rng.uniform(-1,1),rng.uniform(-1,1),rng.uniform(-.8,.6))), rng.uniform(.055,.09))
            p = q; d = d.normalized()+Vector((.05,0,-.38))
end_o = piece("end", end); end_o.location.y = 2*BAY
plant_o = piece("plant", plant); plant_o.location.y = 2*BAY
entry_o = piece("entry", entry); entry_o.location.y = -BAY
for k in (-1,0,1): bay_lights(k*BAY)
area("room", (0, 2*BAY+1.4, 3.02), .3, 1.4, 38, (0,0,-1)); area("counter", (0, 2*BAY+1.0, 3.01), .3, .6, 14, (0,.7,-1)); area("nook", (.1, 2*BAY+1.5, 3.01), .2, 1.0, 14, (0,0,-1)); area("pic", (0, 2*BAY+2.3, 1.13), 1.0, .03, 5, (0,.3,1))
area("reveal", (0, 2*BAY+.17, .05), 1.4, .05, 3, (0,0,1))

# --- bake
S.render.engine = "CYCLES"; S.cycles.device = "CPU"; S.cycles.samples = samples
S.cycles.max_bounces = 6; S.render.threads_mode = 'FIXED'; S.render.threads = max(1, os.cpu_count()-3); S.cycles.sample_clamp_indirect = 4
S.render.bake.margin = 6; S.render.bake.use_clear = True
w = bpy.data.worlds.new("w"); S.world = w
def bake(o, size):
    if o.name not in pieces: return
    size = int(size*scale)
    img = bpy.data.images.new(o.name, size, size, float_buffer=True, alpha=False); img.colorspace_settings.name = "Non-Color"
    for m in MATS.values():
        n = m.node_tree.nodes.get("bake") or m.node_tree.nodes.new("ShaderNodeTexImage")
        n.name = "bake"; n.image = img; m.node_tree.nodes.active = n
    bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); bpy.context.view_layer.objects.active = o
    o.data.uv_layers["Light"].active = True
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT","INDIRECT"})
    img.filepath_raw = os.path.join(out, o.name+".exr"); img.file_format = "OPEN_EXR"; img.save()
    print("BAKED", o.name, flush=True)
bake(bay_shell, 1024); bake(bay_furn, 2048); bake(end_o, 1024); bake(entry_o, 512)

# --- reflection panorama from eye height in the middle bay
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); S.collection.objects.link(cam); S.camera = cam
cam.data.type = "PANO"
try: cam.data.panorama_type = "EQUIRECTANGULAR"
except Exception: cam.data.cycles.panorama_type = "EQUIRECTANGULAR"
cam.location = (0, 1, 1.45); cam.rotation_euler = (math.pi/2, 0, 0)
S.render.resolution_x, S.render.resolution_y = 1024, 512; S.cycles.samples = 32; S.cycles.use_denoising = True
led = MATS["led"].node_tree.nodes["Principled BSDF"]; led.inputs["Emission Color"].default_value = (*WARM,1); led.inputs["Emission Strength"].default_value = 14
for o in S.objects:
    if o.type == "LIGHT": o.visible_camera = o.name.startswith(("fill","rack","cove"))
S.render.image_settings.file_format = "HDR"; S.render.filepath = os.path.join(out, "env.hdr")
if "env" in pieces: bpy.ops.render.render(write_still=True)

# --- export
for o in (bay_shell, bay_furn, end_o, entry_o, plant_o): o.location = (0,0,0)
bpy.ops.object.select_all(action="DESELECT")
for o in (bay_shell, bay_furn, end_o, entry_o, plant_o): o.select_set(True); o.data.uv_layers["UVMap"].active = True
bpy.ops.export_scene.gltf(filepath=os.path.join(out, "cellar.glb"), use_selection=True, export_yup=True, export_animations=False)
json.dump(dict(bay=BAY, halfWidth=W, rack=RACK, endDepth=2.6, sockets=SOCKETS), open(os.path.join(out,"layout.json"),"w"))
print("DONE")
