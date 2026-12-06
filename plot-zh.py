import json
from PIL import Image, ImageDraw, ImageFont

D = json.load(open(r'C:\ws\compaction-check\result.json', encoding='utf-8'))
real = sorted(D.get('raw', {}).get('real') or D.get('real') or [])
placebo = sorted(D.get('raw', {}).get('placebo') or D.get('placebo') or [])
R = D.get('compaction') or D.get('R') or {}
P = D.get('placebo') or D.get('P') or {}

W, H = 1400, 780
ML, MR, MT, MB = 120, 60, 110, 100
img = Image.new('RGB', (W, H), 'white')
d = ImageDraw.Draw(img)

CB = r'C:\Windows\Fonts\msyhbd.ttc'
CR = r'C:\Windows\Fonts\msyh.ttc'
def F(sz, bold=False):
    return ImageFont.truetype(CB if bold else CR, sz)

F_T = F(34, True)
F_S = F(20)
F_X = F(17)
F_L = F(20, True)

XMIN, XMAX = -250, 110
def px(x): return ML + (x - XMIN) / (XMAX - XMIN) * (W - ML - MR)
def py(y): return H - MB - y * (H - MT - MB)

for gx in range(-250, 111, 50):
    d.line([(px(gx), py(0)), (px(gx), py(1))], fill=(238, 238, 238))
    d.text((px(gx) - 16, py(0) + 9), str(gx), font=F_X, fill=(120, 120, 120))
for gy in [0, .25, .5, .75, 1.0]:
    d.line([(px(XMIN), py(gy)), (px(XMAX), py(gy))], fill=(238, 238, 238))
    d.text((ML - 54, py(gy) - 10), f'{int(gy*100)}%', font=F_X, fill=(120, 120, 120))

d.line([(px(XMIN), py(0)), (px(XMAX), py(0))], fill=(60, 60, 60), width=2)
d.line([(px(XMIN), py(0)), (px(XMIN), py(1))], fill=(60, 60, 60), width=2)

def cdf(v):
    n = len(v)
    return [(x, (i + 1) / n) for i, x in enumerate(v)]

pp = [(px(x), py(y)) for x, y in cdf(placebo)]
pr = [(px(x), py(y)) for x, y in cdf(real)]
d.line(pp, fill=(175, 175, 175), width=4, joint='curve')
d.line(pr, fill=(220, 60, 60), width=5, joint='curve')
for x, y in cdf(placebo):
    d.ellipse([px(x) - 3, py(y) - 3, px(x) + 3, py(y) + 3], fill=(150, 150, 150))
for x, y in cdf(real):
    d.ellipse([px(x) - 6, py(y) - 6, px(x) + 6, py(y) + 6], fill=(220, 60, 60))

d.text((ML, 30), '上下文压缩点 vs. 安慰剂对照：输出长度怎么变', font=F_T, fill=(25, 25, 25))
d.text((ML, 76), 'DeepSeek Harness 会话记录 · 扫描 259 个文件 · 窗口 = 前后各 30 步', font=F_S, fill=(110, 110, 110))
d.text((px(-95), H - MB + 54), '平均输出长度的降幅（%）—— 越大表示压缩后说得越少', font=F_X, fill=(90, 90, 90))

lx, ly = px(-238), py(0.62)
d.line([(lx, ly), (lx + 48, ly)], fill=(220, 60, 60), width=5)
d.text((lx + 58, ly - 12), f'真压缩点  n={len(real)}  中位降幅 {R.get("median", "?")}%', font=F_L, fill=(40, 40, 40))
d.line([(lx, ly + 40), (lx + 48, ly + 40)], fill=(175, 175, 175), width=4)
d.text((lx + 58, ly + 28), f'假检查点  n={len(placebo)}  中位降幅 {P.get("median", "?")}%', font=F_L, fill=(40, 40, 40))
d.text((lx, ly + 86), '有影响，但不严重：降幅超过 20% 的占 59% vs 38%', font=F_S, fill=(120, 120, 120))

out = r'C:\ws\compaction-check\chart-zh.png'
img.save(out)
print('saved', out, 'real', len(real), 'placebo', len(placebo))
