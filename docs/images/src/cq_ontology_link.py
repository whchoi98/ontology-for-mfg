"""How a competency question (CQ) is linked to the ontology: from the question to the coverage count.

Draws docs/images/cq-ontology-link-ko-{dark,light}.{svg,png}. The figure answers two questions:
is there a function that proposes classes and relationships for a CQ (`POST /api/cq/suggest`),
and how a saved CQ is tied to the ontology (the names are read out of its query and held against
`ontology/registry.py`; nothing is typed in by hand).

Every value comes from the code (api/services/cq_suggest.py, api/services/cq.py,
api/services/cypher_guard.py, ontology/cypher_refs.py, ontology/registry.py, web/app/cq/page.tsx),
from ADR-014, and from the production check of 2026-12-14. The counts (22 classes, 27 relationship
types, 34 directed patterns, 15 entry classes, 102 aliases, coverage 15/22 and 15/27) were computed
from the registry and the 8 seeded CQs on that day. When one of them changes, change T here and
rebuild. No environment identifier (account ID, ARN, resource name) goes into the figure.

Colors: orange for the path of one suggestion request, slate for neutral frames and for what
follows a suggestion (save, read, verify), purple for reads of the ontology registry, yellow for
storage.

Rebuild: this module needs infokit.py and buildkit.py of the aws-infographic skill (and its AWS
icon bundle) in the same folder, plus the NanumSquareOTF and D2Coding fonts.
    python buildkit.py build cq_ontology_link:cq-ontology-link-ko
The files land in build/ as <name>_16x9_{dark,light}.{svg,png}; copy them to docs/images/ as
cq-ontology-link-ko-<theme>.<ext>. The `/cq` page shows the dark PNG: copy it to
web/public/figures/ as well (tests/integration/test_web_figures.py fails when the two differ).
"""

from infokit import (
    CODE_FAMILY,
    THEMES,
    Doc,
    badge,
    card,
    cw,
    footer_note,
    header,
    rw,
    tag,
    wrap_balanced,
)

X0, X1 = 48, 1872  # left and right edge of the body
W = X1 - X0

# The neutral color of frames, network elements and the path after a suggestion. A new color needs both themes and its F twin.
THEMES["dark"].update(slate="#A6ABBE", slateF="#A6ABBE")
THEMES["light"].update(slate="#5F6B7A", slateF="#8A94A2")

USER = "pictogram/user-desktop"
CF = "service/Amazon-CloudFront"
LAMBDA = "service/AWS-Lambda"
COGNITO = "service/Amazon-Cognito"
ELB = "service/Elastic-Load-Balancing"
VPCE = "resource/Amazon-VPC_Endpoints"
ECS = "service/Amazon-Elastic-Container-Service"
SVC = "resource/Amazon-Elastic-Container-Service_Service"
AURORA = "service/Amazon-Aurora"
NEPTUNE = "service/Amazon-Neptune"
BEDROCK = "service/Amazon-Bedrock"
CWATCH = "service/Amazon-CloudWatch"
SECRETS = "service/AWS-Secrets-Manager"
REGION = "group/Region_32"
VPC = "group/Virtual-private-cloud-VPC_32"
PUB = "group/Public-subnet_32"
PRIV = "group/Private-subnet_32"

T = dict(
    title="CQ와 온톨로지 연결의 상세 아키텍처: 질문 입력에서 커버리지 집계까지",
    sub_en="From a question to its classes and relationships",
    sub_ko="주황은 제안 요청 한 번의 경로(번호 순서), 회색은 저장과 검증처럼 제안 뒤의 경로, 보라는 온톨로지 레지스트리 참조",
    note="구성과 동작은 2026-12-14 코드 판독, 건수는 같은 날 레지스트리와 시드 CQ 8건으로 계산, 같은 날 운영 점검에서 저장소는 Aurora, CQ 7건 데이터 단계 통과, 제안 응답 시간과 부하는 측정하지 않음, 요금은 서울 리전 단가",
    out="AWS 밖",
    user=dict(title="작성자 브라우저", lines=["web 서비스 /cq 화면"]),
    screen=dict(
        title="화면 동작",
        lines=["온톨로지 연결 제안 요청", "제안을 편집기에 적용", "검토 뒤 저장 (5번)"],
    ),
    edge="엣지 (us-east-1)",
    region=("서울 리전 (ap-northeast-2)", "CDK 스택 6개, edge 스택만 us-east-1"),
    cf=dict(title="CloudFront", lines=["사용자 지정 도메인", "원본 요청에 확인 헤더 추가"]),
    edgefn=dict(title="Lambda@Edge", lines=["viewer-request", "로그인 쿠키가 없으면 302"]),
    cognito=dict(title="Cognito 사용자 풀", lines=["Hosted UI 로그인", "ID 토큰은 api가 검증"]),
    vpc=("VPC", "ECS Fargate 클러스터", "가용 영역 2개"),
    pub="퍼블릭 서브넷",
    priv="프라이빗 서브넷",
    alb=dict(
        title="ALB",
        chip="HTTP :80",
        lines=["CloudFront 접두사|목록만 허용", "확인 헤더가|다르면 403", "/api/*는 api 서비스"],
    ),
    vpce=dict(
        title="VPC 엔드포인트",
        lines=[
            "인터페이스 엔드포인트:|Bedrock 런타임,|Secrets Manager 등",
            "제안 한 번에 Bedrock|호출 최대 2회",
        ],
        value="GB당 0.01 USD",
    ),
    ifce="인터페이스 엔드포인트",
    task=("api 서비스", "FastAPI, 작업 2개, 이미지에 ontology 패키지 포함"),
    m2=dict(
        title="요청 수신과 입력 검사",
        chip="POST /api/cq/suggest",
        lines=["Guardrails INPUT으로 질문 검사", "차단 시 모델 없이 규칙 경로"],
    ),
    m3=dict(
        title="제안 생성",
        lines=[
            "**모델 경로** 클래스 22개와 관계|방향 목록에서 Haiku가 선택",
            "**규칙 경로** 별칭 102개 일치 뒤|레지스트리 최단 경로로 연결",
        ],
    ),
    m4=dict(
        title="레지스트리 대조",
        lines=[
            "없는 이름은 gaps로 이동",
            "쓰기 구문이 든 질의 초안 폐기",
            "질의 초안도 analyze로 정적 검사",
            "응답 source: model, rules",
        ],
    ),
    reg=dict(
        chip="ontology/registry.py",
        text="단일 원본: 클래스 22개, 관계 27종, 방향 있는 패턴 34개, 진입 클래스 15개",
    ),
    m5=dict(
        title="작성자 확정과 저장",
        chip="POST /api/cq",
        lines=["질문, 질의, 매개변수, 기대 결과", "쓰기 구문은 거부, 없는 이름은 허용"],
    ),
    m6=dict(
        title="질의에서 연결 추출",
        lines=[
            "cypher_refs가 질의를 정규식 판독",
            "레이블, 관계, 방향, $매개변수",
            "조회할 때마다 계산, 저장 없음",
        ],
    ),
    m7=dict(
        title="커버리지 집계",
        chip="GET /api/cq/coverage",
        lines=["없는 개념 2개: 재고, 창고"],
        value="클래스 15/22, 관계 15/27",
    ),
    aurora=dict(
        title="Aurora PostgreSQL",
        chip="mfg_docs (jsonb)",
        lines=[
            "CQ 한 건이 문서 한 개: 질문, 질의, 매개변수, 없는 개념",
            "온톨로지 연결 정보는 문서에 저장하지 않음",
        ],
    ),
    neptune=dict(
        title="Neptune",
        chip="openCypher, 읽기 전용",
        lines=[
            "데이터 단계 검증에서만 조회",
            "제안과 온톨로지 단계 검사는 그래프 조회 없음",
        ],
    ),
    guard=dict(
        title="Bedrock Guardrails",
        lines=["질문 원문을 INPUT으로 1회 검사", "검사 호출 실패 시 통과 처리"],
        value="점검 질문 11건 중 차단 0건",
    ),
    haiku=dict(
        title="Bedrock Converse",
        chip="claude-haiku-5-5",
        lines=["강제 도구 호출 emit_mapping", "maxTokens 1200, 샘플링 값 없음"],
        value="한도 20초, 초과 시 규칙 경로",
    ),
    cwatch=dict(
        title="CloudWatch Logs", lines=["가드레일 차단, 모델 실패,", "한도 초과를 로그로 기록"]
    ),
    secrets=dict(title="Secrets Manager", lines=["Aurora 접속 정보 보관", "api가 연결할 때 조회"]),
    panels=[
        (
            "제안 결과 구성",
            [
                "필드: classes, relations, entry_class, gaps, cypher, params, check",
                "source는 model 또는 rules, 가드레일 차단은 guardrail_blocked로 표시",
                "예시: CQ-0001 질문의 규칙 경로 결과, 진입 클래스는 Component",
                "`(Component)-[:SUPPLIED_BY]->(Supplier)-[:LOCATED_IN]->(Region)`",
            ],
        ),
        (
            "연결 방식",
            [
                "연결의 원본은 검증 질의, 손으로 적는 연결 정보 없음",
                "판독 대상: 레이블, 관계 유형, 방향 있는 패턴, 관계 속성, $매개변수",
                "없는 이름과 반대 방향 패턴은 온톨로지 단계 실패 (그래프 불필요)",
                "schema.ttl, 적재기, 채팅 프롬프트도 같은 레지스트리에서 파생",
            ],
        ),
        (
            "한계",
            [
                "제안은 스키마 수준, 인스턴스 노드와 데이터는 조회하지 않음",
                "규칙 경로 초안은 MATCH와 id 반환뿐, 조건과 집계와 매개변수 없음",
                "방향 없는 패턴은 방향 검사 제외, 노드 속성 이름은 검사 대상 아님",
                "제안은 저장되지 않는 초안, 작성자가 검토 뒤 저장해야 CQ로 등록",
            ],
        ),
    ],
)

SUGGEST = "orange"  # one suggestion request, in number order
AFTER = "slate"  # what follows a suggestion: sign-in, save, read, data-stage run
REG = "purple"  # reads of the ontology registry


def new_page(theme):
    """The canvas with the title, the two subtitle lines and the note. Sizes are for a figure shown 1280 px wide."""
    d = Doc(1920, 1080, theme)
    d.rect(0, 0, 1920, 1080, fill="bg")
    header(d, X0, 78, T["title"], T["sub_en"], T["sub_ko"], tsize=46, ssize=23, kosize=20)
    footer_note(d, X1, 1066, T["note"], size=18)
    return d


def code_chip(d, x, y, s, size=17, h=32, pad=11, box=None):
    """A resource name, an endpoint or a pattern in the code font inside a small box. Returns its width."""
    w = cw(s, size) + 2 * pad
    d.rect(x, y, w, h, rx=8, fill="panel", stroke="chipline", sw=1.1)
    d.text(x + pad, y + h / 2 + size * 0.35, s, size, 400, "text", box=box, family=CODE_FAMILY)
    return w


def lines_of(text, size, w, weight=400):
    """Wrap text to width w; a "|" in the text forces a break there."""
    out = []
    for part in text.split("|"):
        out += wrap_balanced(part, size, weight, w) if rw(part, size, weight) > w else [part]
    return out


def comp(d, x, y, w, h, s, icon=None, color=None, isz=38, tsize=20, ssize=17):
    """A component card: icon and title on the first row, then a code chip, wrapped lines and a measured value."""
    box = (x, y, w, h)
    d.rect(
        x,
        y,
        w,
        h,
        rx=12,
        fill=(color + "F") if color else "panel",
        fo=0.08 if color else None,
        stroke=color or "line2",
        sw=1.5 if color else 1.3,
    )
    tx = x + 16
    if icon:
        d.icon(icon, x + 14, y + 12, isz)
        tx = x + 14 + isz + 12
    d.text(tx, y + 12 + isz / 2 + tsize * 0.36, s["title"], tsize, 700, "text", box=box)
    cy = y + 12 + isz + 8
    if s.get("chip"):
        code_chip(d, x + 16, cy, s["chip"], 16, h=30, pad=9, box=box)
        cy += 38
    for entry in s.get("lines", ()):
        for ln in lines_of(entry, ssize, w - 32):
            d.text(x + 16, cy + ssize, ln, ssize, 400, "text2", box=box)
            cy += 24
    if s.get("value"):
        d.text(x + 16, cy + ssize + 2, s["value"], ssize, 700, SUGGEST, box=box)


def mod(d, x, y, w, h, s, num, color=None):
    """A step inside the api task: number, title, an endpoint in the code font, wrapped lines and a counted value."""
    box = (x, y, w, h)
    d.rect(
        x,
        y,
        w,
        h,
        rx=12,
        fill=(color + "F") if color else "panel",
        fo=0.08 if color else None,
        stroke=color or "line2",
        sw=1.5 if color else 1.3,
    )
    d.text(x + 24, y + 29, s["title"], 19, 700, "text", box=box)
    cy = y + 38
    if s.get("chip"):
        code_chip(d, x + 14, cy, s["chip"], 15, h=28, pad=9, box=box)
        cy += 32
    for entry in s.get("lines", ()):
        for ln in lines_of(entry, 17, w - 28):
            d.text(x + 14, cy + 17, ln, 17, 400, "text2", box=box)
            cy += 24
    if s.get("value"):
        d.text(x + 14, cy + 17, s["value"], 17, 700, SUGGEST, box=box)
    badge(d, x + 3, y + 3, num, r=14, size=16)


def store(d, x, y, w, h, s, icon):
    """A database as a flat card: icon, title and a code chip on one row, then two lines."""
    box = (x, y, w, h)
    d.rect(x, y, w, h, rx=12, fill="yellowF", fo=0.08, stroke="yellow", sw=1.5)
    d.icon(icon, x + 14, y + 10, 30)
    d.text(x + 54, y + 32, s["title"], 20, 700, "text", box=box)
    code_chip(d, x + 54 + rw(s["title"], 20, 700) + 14, y + 11, s["chip"], 15, h=28, pad=9, box=box)
    for i, ln in enumerate(s["lines"]):
        d.text(x + 16, y + 65 + i * 24, ln, 17, 400, "text2", box=box)


def subnet_mark(d, x, mid, text, icon=None, size=15, h=24, box=None):
    """The subnet of a node: the AWS group icon and a neutral chip, centered on mid. Returns the width used."""
    x0 = x
    if icon:
        d.icon(icon, x, mid - 11, 22)
        x += 27
    x += tag(d, x, mid - h / 2, text, color="slate", size=size, h=h, pad=10, box=box)
    return x - x0


def gate(d, xr, mid, text, size=15, h=26, pad=11):
    """A network element as a chip on a path, right edge at xr. Returns its left edge."""
    w = rw(text, size, 700) + 2 * pad
    x, y = xr - w, mid - h / 2
    d.rect(x, y, w, h, rx=h / 2, fill="card")  # hides the paths under the chip
    tag(d, x, y, text, color="slate", size=size, h=h, pad=pad)
    return x


def frame(d, x, y, w, h, color="slate", dashed=True, fo=0.05, sw=1.4):
    d.rect(
        x,
        y,
        w,
        h,
        rx=14,
        fill=color + "F",
        fo=fo,
        stroke=color,
        sw=sw,
        dash="8 6" if dashed else None,
    )


def panel(d, x, y, w, h, title, items):
    """A panel under the map: a title and one-line items; an item in backticks is drawn in the code font."""
    box = (x, y, w, h)
    card(d, x, y, w, h)
    d.text(x + 22, y + 38, title, 22, 700, "text", box=box)
    yy = y + 72
    for it in items:
        if it.startswith("`"):
            code_chip(d, x + 40, yy - 21, it.strip("`"), 15, h=30, pad=10, box=box)
        else:
            d.circle(x + 28, yy - 17 * 0.33, 2.8, fill="muted")
            d.text(x + 40, yy, it, 17, 400, "text2", box=box)
        yy += 33


def actor(d, x, y, w, h, s, icon):
    """Something outside AWS: a pictogram on the left, the title and one line on the right."""
    box = (x, y, w, h)
    d.rect(x, y, w, h, rx=12, fill="panel", stroke="line2", sw=1.3)
    d.icon(icon, x + 8, y + (h - 56) / 2, 56)
    d.text(x + 74, y + h / 2 - 5, s["title"], 20, 700, "text", box=box)
    d.text(x + 74, y + h / 2 + 20, s["lines"][0], 17, 400, "text2", box=box)


def notes(d, x, y, w, h, s):
    """A card without an icon: a title and short lines (what the page does)."""
    box = (x, y, w, h)
    d.rect(x, y, w, h, rx=12, fill="panel", stroke="line2", sw=1.3)
    d.text(x + 16, y + 29, s["title"], 18, 700, "text", box=box)
    for i, ln in enumerate(s["lines"]):
        d.text(x + 16, y + 53 + i * 23, ln, 16, 400, "text2", box=box)


def landscape(theme):
    d = new_page(theme)
    top, mb = 150, 828  # the map

    # ---- zones: outside AWS, the edge, the Region with its VPC
    lx, lw = X0, 264
    out_h = 246
    frame(d, lx, top, lw, out_h, "slate", True, 0.04)
    d.text(lx + 16, top + 31, T["out"], 19, 700, "muted")
    ey0 = top + out_h + 14
    card(d, lx, ey0, lw, mb - ey0)
    d.icon(REGION, lx + 14, ey0 + 10, 28)
    d.text(lx + 50, ey0 + 31, T["edge"], 19, 700, "text")
    rx0 = lx + lw + 14
    card(d, rx0, top, X1 - rx0, mb - top)
    d.icon(REGION, rx0 + 14, top + 10, 28)
    d.text(rx0 + 50, top + 31, T["region"][0], 19, 700, "text")
    d.text(rx0 + 50 + rw(T["region"][0], 19, 700) + 14, top + 31, T["region"][1], 16, 400, "muted")
    qw = 296  # the column of Regional services outside the VPC
    qx = X1 - 14 - qw
    ex, ey = rx0 + 14, top + 48
    ew = qx - 34 - ex
    frame(d, ex, ey, ew, mb - 14 - ey, "slate", True, 0.05)
    hx = ex + 14
    d.icon(VPC, hx, ey + 8, 30)
    d.text(hx + 38, ey + 30, T["vpc"][0], 20, 700, "text")
    hx += 38 + rw(T["vpc"][0], 20, 700) + 20
    d.icon(ECS, hx, ey + 8, 30)
    d.text(hx + 38, ey + 30, T["vpc"][1], 20, 700, "text")
    d.text(hx + 38 + rw(T["vpc"][1], 20, 700) + 14, ey + 30, T["vpc"][2], 16, 400, "muted")
    sy = ey + 48  # the subnets start here
    ay = sy + 42  # the first row of cards in a subnet
    pubx, pubw = ex + 14, 210
    alb_h = 226
    frame(d, pubx, sy, pubw, ay + alb_h + 14 - sy, "slate", False, 0.04, 1.1)
    subnet_mark(d, pubx + 14, sy + 20, T["pub"], PUB, size=16, h=26)
    prx = pubx + pubw + 14
    prw = ex + ew - 14 - prx
    frame(d, prx, sy, prw, mb - 28 - sy, "slate", False, 0.04, 1.1)
    subnet_mark(d, prx + 14, sy + 20, T["priv"], PRIV, size=16, h=26)

    # ---- outside AWS and the edge
    c1, c1w = lx + 14, lw - 28
    uy = top + 44
    actor(d, c1, uy, c1w, 72, T["user"], USER)
    badge(d, c1 + 3, uy + 3, 1, r=14, size=16)
    scy, sch = uy + 84, 106
    notes(d, c1, scy, c1w, sch, T["screen"])
    ch, cgap = 106, 19
    cfy = ey0 + 48
    fny = cfy + ch + cgap
    cgy = fny + ch + cgap
    comp(d, c1, cfy, c1w, ch, T["cf"], icon=CF, isz=32, tsize=19)
    comp(d, c1, fny, c1w, ch, T["edgefn"], icon=LAMBDA, isz=32, tsize=19)
    comp(d, c1, cgy, c1w, ch, T["cognito"], icon=COGNITO, isz=32, tsize=19)

    # ---- the public subnet: the load balancer; under it the endpoints the Bedrock calls pass
    ax, aw = pubx + 14, pubw - 28
    comp(d, ax, ay, aw, alb_h, T["alb"], icon=ELB, isz=32, ssize=16)
    vy = ay + alb_h + 28
    comp(d, pubx, vy, pubw, mb - 28 - vy, T["vpce"], icon=VPCE, isz=24, tsize=18, ssize=16)

    # ---- the private subnets: the api task with the steps inside it, and the two databases
    fx, fw_ = prx + 14, prw - 28
    h1, hb, h2, rgap = 138, 38, 124, 16
    fh = 36 + h1 + rgap + hb + rgap + h2 + 12
    frame(d, fx, ay, fw_, fh, "slate", False, 0.07, 1.5)
    d.icon(SVC, fx + 12, ay + 5, 26)
    d.text(fx + 46, ay + 25, T["task"][0], 19, 700, "text")
    d.text(fx + fw_ - 14, ay + 24, T["task"][1], 16, 400, "muted", "end")
    cgapx = 26
    mw = (fw_ - 28 - 2 * cgapx) / 3
    m1x = fx + 14
    m2x = m1x + mw + cgapx
    m3x = m2x + mw + cgapx
    r1 = ay + 36
    by = r1 + h1 + rgap
    r2 = by + hb + rgap
    mod(d, m1x, r1, mw, h1, T["m2"], 2, color=SUGGEST)
    mod(d, m2x, r1, mw, h1, T["m3"], 3, color=SUGGEST)
    mod(d, m3x, r1, mw, h1, T["m4"], 4, color=SUGGEST)
    bw = fw_ - 28
    d.rect(m1x, by, bw, hb, rx=10, fill="purpleF", fo=0.1, stroke=REG, sw=1.5)
    cwid = code_chip(d, m1x + 10, by + 5, T["reg"]["chip"], 15, h=28, pad=9, box=(m1x, by, bw, hb))
    d.text(m1x + 10 + cwid + 14, by + 25, T["reg"]["text"], 17, 700, "text", box=(m1x, by, bw, hb))
    mod(d, m1x, r2, mw, h2, T["m5"], 5)
    mod(d, m2x, r2, mw, h2, T["m6"], 6)
    mod(d, m3x, r2, mw, h2, T["m7"], 7)
    dby = ay + fh + 12
    dbh = mb - 28 - 14 - dby
    dbw = (fw_ - 14) / 2
    nx = fx + dbw + 14
    store(d, fx, dby, dbw, dbh, T["aurora"], AURORA)
    store(d, nx, dby, dbw, dbh, T["neptune"], NEPTUNE)

    # ---- Regional services outside the VPC
    gy0, gh = top + 56, 140
    hy0, hh = gy0 + gh + 14, 190
    wy0, wh = hy0 + hh + 14, 102
    sy0 = wy0 + wh + 14
    comp(d, qx, gy0, qw, gh, T["guard"], icon=BEDROCK, isz=34, tsize=19)
    comp(d, qx, hy0, qw, hh, T["haiku"], icon=BEDROCK, isz=34, tsize=19)
    comp(d, qx, wy0, qw, wh, T["cwatch"], icon=CWATCH, isz=24, tsize=18, ssize=16)
    comp(d, qx, sy0, qw, wh, T["secrets"], icon=SECRETS, isz=24, tsize=18, ssize=16)

    # ---- the paths
    # 1: the page to CloudFront; every request passes the viewer-request function, then the load balancer
    ux = c1 + c1w - 18
    d.arrow([(ux, scy + sch), (ux, cfy - 4)], color=SUGGEST, sw=2.2)
    d.arrow([(c1 + 58, cfy + ch), (c1 + 58, fny - 4)], color=SUGGEST, sw=2.2)
    d.arrow([(c1 + 58, fny + ch), (c1 + 58, cgy - 4)], color=AFTER, sw=2.2)
    d.arrow([(c1 + c1w, cfy + 40), (ax - 4, cfy + 40)], color=SUGGEST, sw=2.2)
    # 2: the suggestion request reaches the api; 3 and 4 follow inside the task
    ym1 = r1 + h1 / 2
    d.arrow([(ax + aw, ym1), (m1x - 4, ym1)], color=SUGGEST, sw=2.2)
    d.arrow([(m1x + mw, ym1), (m2x - 4, ym1)], color=SUGGEST, sw=2.2)
    d.arrow([(m2x + mw, ym1), (m3x - 4, ym1)], color=SUGGEST, sw=2.2)
    # the two Bedrock calls leave the VPC through the interface endpoint
    l1, l2 = sy + 16, sy + 30
    g1x, g2x = m1x + mw - 62, m2x + mw / 2
    d.arrow([(g1x, r1), (g1x, l1), (qx - 4, l1)], color=SUGGEST, sw=2.2, r=8)
    hy = hy0 + 80
    d.arrow(
        [(g2x, r1), (g2x, l2), (qx - 17, l2), (qx - 17, hy), (qx - 4, hy)],
        color=SUGGEST,
        sw=2.2,
        r=8,
    )
    gate(d, fx + fw_ - 4, (l1 + l2) / 2, T["ifce"])
    # the registry is read by the suggestion, by the link and by the coverage count
    for mx in (m2x, m3x):
        d.arrow([(mx + mw / 2, by), (mx + mw / 2, r1 + h1 + 4)], color=REG, sw=2.2)
        d.arrow([(mx + mw / 2, by + hb), (mx + mw / 2, r2 - 4)], color=REG, sw=2.2)
    # 5: the author saves; 6: the link is read out of the stored query; 7: coverage counts the links
    ym2 = r2 + h2 / 2
    vx = (pubx + pubw + prx) / 2
    d.arrow(
        [(ax + aw, ay + alb_h - 30), (vx, ay + alb_h - 30), (vx, ym2), (m1x - 4, ym2)],
        color=AFTER,
        sw=2.2,
        r=8,
    )
    d.arrow([(m1x + mw / 2, r2 + h2), (m1x + mw / 2, dby - 4)], color=AFTER, sw=2.2)
    d.arrow([(m2x + 72, dby), (m2x + 72, r2 + h2 + 4)], color=AFTER, sw=2.2)
    d.arrow([(m2x + mw, ym2), (m3x - 4, ym2)], color=AFTER, sw=2.2)
    # the data stage of a verification run is the only step that asks the graph
    d.arrow([(m2x + mw - 60, r2 + h2), (m2x + mw - 60, dby - 4)], color=AFTER, sw=2.2)

    # ---- the three panels
    y2, g = mb + 16, 16
    w3 = (W - 2 * g) / 3
    for i, (title, items) in enumerate(T["panels"]):
        panel(d, X0 + i * (w3 + g), y2, w3, 1044 - y2, title, items)
    return d.svg()
