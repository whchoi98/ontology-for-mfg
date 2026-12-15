"""Detailed architecture of the competency question (CQ) cycle: define, share, verify.

Draws docs/images/cq-cycle-ko-{dark,light}.{svg,png}: where one CQ goes on its way from the
`/cq` page to a stored record, a review status and a verification run. The numbers follow the
cycle (define, store, share, ontology stage, data stage, regression and coverage), not one
HTTP request. Every value comes from the code (api/services/cq.py, cq_suggest.py,
cypher_guard.py, store.py, api/routers/cq.py), the CDK stacks and the production check of
2026-12-14; sources.md next to this file lists each one. When the code changes, change T here
and rebuild.

Text: Korean only (T). Colors: slate for neutral frames, network elements and the paths taken
now and then, orange for the path every CQ takes and for key numbers, yellow for storage.
No environment identifier (account ID, ARN, resource name, domain) goes into the figure.

Rebuild: this module needs infokit.py and buildkit.py of the aws-infographic skill (and its AWS
icon bundle) in the same folder, plus the NanumSquareOTF and D2Coding fonts.
    python buildkit.py build cq_cycle:cq-cycle-ko
The files land in build/ as cq-cycle-ko_16x9_{dark,light}.{svg,png}; copy them to docs/images/
as cq-cycle-ko-<theme>.<ext>. The `/cq` page shows the dark PNG: copy it to web/public/figures/ as
well (tests/integration/test_web_figures.py fails when the two differ). The same-layout
PowerPoint comes from pptkit.py of the skill:
    python pptkit.py build --name cq-cycle-ko cq_cycle:cq-cycle-ko
"""

from infokit import (
    CODE_FAMILY,
    THEMES,
    Doc,
    badge,
    card,
    cw,
    dot_list,
    footer_note,
    header,
    rw,
    tag,
    wrap_balanced,
)

X0, X1 = 48, 1872  # left and right edge of the body
W = X1 - X0

# The neutral color of frames, network elements and the occasional path. A new color needs both themes and its F twin.
THEMES["dark"].update(slate="#A6ABBE", slateF="#A6ABBE")
THEMES["light"].update(slate="#5F6B7A", slateF="#8A94A2")

USERS = "pictogram/app-users"
CF = "service/Amazon-CloudFront"
LAMBDA = "service/AWS-Lambda"
COGNITO = "service/Amazon-Cognito"
ELB = "service/Elastic-Load-Balancing"
ECS = "service/Amazon-Elastic-Container-Service"
SVC = "resource/Amazon-Elastic-Container-Service_Service"
AURORA = "service/Amazon-Aurora"
NEPTUNE = "service/Amazon-Neptune"
BEDROCK = "service/Amazon-Bedrock"
SECRETS = "service/AWS-Secrets-Manager"
ECR = "service/Amazon-Elastic-Container-Registry"
REGION = "group/Region_32"
VPC = "group/Virtual-private-cloud-VPC_32"
PUB = "group/Public-subnet_32"
PRIV = "group/Private-subnet_32"

T = dict(
    title="CQ 사이클의 상세 아키텍처: 질문 정의에서 회귀 검증까지",
    sub_en="Define, share, verify",
    sub_ko="주황 화살표는 CQ 한 건이 거치는 경로(번호는 사이클 순서), 회색 화살표는 로그인과 연결 제안처럼 가끔 하는 경로",
    note="2026-12-14 운영 점검: 저장소는 Aurora, 기본 CQ 8건 중 CQ-0001~0007은 데이터 단계 통과, CQ-0008은 질의 없는 초안이어서 건너뜀, 구성은 코드와 CDK 스택에서 확인, 부하 시험은 하지 않음",
    out="AWS 밖",
    user=dict(title="팀원 브라우저", lines=["작성자와 검토자"]),
    edge="엣지 (us-east-1)",
    region="서울 리전 (ap-northeast-2)",
    cf=dict(title="CloudFront", lines=["사용자 지정 도메인, HTTPS", "원본 요청에 확인 헤더 추가"]),
    edgefn=dict(title="Lambda@Edge", lines=["viewer-request", "로그인 쿠키가 없으면 302"]),
    cognito=dict(
        title="Cognito 사용자 풀",
        lines=["Hosted UI 로그인", "ID 토큰의 이메일이", "작성자와 승인자 이름"],
    ),
    vpc=(
        "VPC",
        "ECS Fargate 클러스터",
        "ALB는 퍼블릭 서브넷, 작업과 데이터베이스는 프라이빗 서브넷",
    ),
    pub="퍼블릭 서브넷",
    priv="프라이빗 서브넷",
    alb=dict(title="ALB", chip="HTTP :80", lines=["/api/*는 api", "그 외는 web"]),
    web=dict(
        title="web 서비스",
        chip="/cq",
        lines=["정의, 공유, 검증 화면", "커버리지와 전체 검증", "저장소 종류를 함께 표시"],
    ),
    api=("api 서비스", "레지스트리", "ontology/registry.py"),
    define=dict(
        title="정의",
        chip="POST /api/cq",
        lines=["초안으로 시작, id는 CQ-NNNN 순번", "쓰기 구문과 매개변수 불일치는 422"],
    ),
    suggest=dict(
        title="온톨로지 연결 제안",
        chip="POST /api/cq/suggest",
        lines=["클래스, 관계, 진입 클래스, 질의 초안", "모델 예산 20초, 넘으면 규칙 기반"],
    ),
    share=dict(
        title="공유",
        chip="POST /api/cq/{id}/status",
        lines=[
            "초안, 검토 중, 승인, 폐기",
            "댓글은 /comments, 로그인하면 가능",
            "상태 변경은 댓글 이력에 기록",
        ],
    ),
    onto=dict(
        title="검증, 온톨로지 단계",
        chip="POST /api/cq/{id}/run",
        lines=[
            "cypher_guard.analyze가 질의의 이름을 레지스트리와 대조",
            "그래프 없이 판정, 없는 이름은 실패",
        ],
    ),
    data=dict(
        title="검증, 데이터 단계",
        chip="cypher_guard.run_readonly",
        lines=["LIMIT 100, 100행과 32 KB까지", "기대 결과와 대조: 통과, 실패,", "건너뜀, 오류"],
    ),
    regress=dict(
        title="회귀와 커버리지",
        chip="POST /api/cq/run-all",
        lines=[
            "폐기 외 전체를 4건씩 병렬 검증",
            "GET /api/cq/coverage: CQ가 쓰는",
            "클래스와 관계, 안 쓰는 것, 빈틈",
        ],
    ),
    aurora=dict(
        title="Aurora PostgreSQL",
        chip="mfg_docs (jsonb)",
        lines=[
            "Serverless v2, mfg DB",
            "레코드 하나에 CQ 한 건",
            "질문, 검증 질의, 매개변수,",
            "기대 결과, 상태, 댓글, 실행 이력",
            "버전과 작성자 기록",
            "실행 이력은 CQ마다 20건",
        ],
        value="오래된 버전의 수정은 409",
    ),
    neptune=dict(
        title="Neptune",
        chip="openCypher, :8182",
        lines=["api 역할은 읽기 권한만", "쓰기 Cypher는 실행 전 거부"],
    ),
    bedrock=dict(
        title="Bedrock",
        chip="claude-haiku-5-5",
        lines=[
            "Guardrails: 질문 INPUT 검사",
            "차단되면 모델 호출 없이",
            "규칙 기반 경로로 응답",
            "Haiku 5.5: 도구 호출 한 번",
            "제안한 이름도 레지스트리와 대조",
            "없는 이름은 빈틈으로 분류",
        ],
    ),
    secrets=dict(title="Secrets Manager", lines=["Aurora 접속 정보", "api가 읽어 연결에 사용"]),
    ecr=dict(
        title="ECR", lines=["api 이미지에 레지스트리 포함", "레지스트리 변경은 재배포로 반영"]
    ),
    ifce="인터페이스 엔드포인트",
    panels=[
        (
            "상태 전이와 승인 조건",
            [
                "초안, 검토 중, 승인 순서로 진행, 폐기는 초안으로만 복원",
                "검토 요청과 승인은 검증 질의가 있는 CQ만 가능",
                "승인 조건: 온톨로지 검사 통과, 마지막 검증이 실패나 오류가 아님",
                "승인된 CQ의 질문, 질의, 기대 결과를 고치면 검토 중으로 복귀",
            ],
        ),
        (
            "검증 판정",
            [
                "기대 결과 3종: N행 이상, N행 이하, 값 포함",
                "그래프에 연결하지 못하면 건너뜀, 통과로 처리하지 않음",
                "잘린 결과에서 값을 찾지 못하면 실패가 아닌 건너뜀",
                "검증 질의가 없으면 건너뜀, 쓰기 구문이면 오류",
            ],
        ),
        (
            "현재 구현의 한계",
            [
                "검토자와 관리자 역할 없음, 작성자 본인도 승인 가능",
                "알림과 검토자 지정 없음, 상태와 댓글은 화면에서 확인",
                "정의의 이전 버전은 보관하지 않고 버전 번호만 증가",
                "질의, 매개변수, 기대 결과를 바꾸면 실행 이력 삭제",
            ],
        ),
    ],
)

ONCE = "slate"  # sign-in and the ontology suggestion
EACH = "orange"  # the path every CQ takes


def new_page(theme):
    """The canvas with the title, the two subtitle lines and the note. Sizes are for a figure shown 1280 px wide."""
    d = Doc(1920, 1080, theme)
    d.rect(0, 0, 1920, 1080, fill="bg")
    header(d, X0, 78, T["title"], T["sub_en"], T["sub_ko"], tsize=46, ssize=23, kosize=20)
    footer_note(d, X1, 1066, T["note"], size=18)
    return d


def code_chip(d, x, y, s, size=17, h=32, pad=11, box=None):
    """A resource name or a parameter in the code font inside a small box. Returns its width."""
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


def comp(d, x, y, w, h, s, icon=None, num=None, color=None, isz=38, tsize=20, ssize=17, mark=None):
    """A component card: icon and title, then the subnet mark, a code chip, the lines and a value.

    mark is (text, group icon): the subnet the component runs in, on its own row under the title.
    """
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
    if mark:
        subnet_mark(d, x + 16, cy + 12, mark[0], mark[1], box=box)
        cy += 32
    body(d, x, cy, w, s, ssize, box, "yellow" if color == "yellow" else EACH)
    if num:
        badge(d, x + 3, y + 3, num, r=14, size=16)


def body(d, x, cy, w, s, ssize, box, vcolor=EACH):
    """The part of a card under its title: a code chip, the lines and a value in the key color."""
    if s.get("chip"):
        code_chip(d, x + 16, cy, s["chip"], 16, h=30, pad=9, box=box)
        cy += 38
    for entry in s.get("lines", ()):
        for ln in lines_of(entry, ssize, w - 32):
            d.text(x + 16, cy + ssize, ln, ssize, 400, "text2", box=box)
            cy += 24
    if s.get("value"):
        d.text(x + 16, cy + ssize + 2, s["value"], ssize, 700, vcolor, box=box)


def step(d, x, y, w, h, s, num=None, tcolor="text", box=None, plate=True):
    """One step of the cycle inside the api service: a numbered title, the request and what it does."""
    box = box or (x, y, w, h)
    if plate:
        d.rect(x, y, w, h, rx=12, fill="panel", stroke="line2", sw=1.3)
    d.text(x + 16, y + 29, s["title"], 20, 700, tcolor, box=box)
    body(d, x, y + 40, w, s, 17, box)
    if num:
        badge(d, x + 3, y + 3, num, r=14, size=16)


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
    d.rect(x, y, w, h, rx=h / 2, fill="card")  # hides the path under the chip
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
    box = (x, y, w, h)
    card(d, x, y, w, h)
    d.text(x + 22, y + 38, title, 22, 700, "text", box=box)
    dot_list(d, x + 24, y + 72, w - 46, items, size=17, lh=24, gap=9, color="text2", box=box)


def actor(d, x, y, w, h, s, icon):
    """Something outside AWS: a pictogram on the left, the title and one line on the right."""
    box = (x, y, w, h)
    d.rect(x, y, w, h, rx=12, fill="panel", stroke="line2", sw=1.3)
    d.icon(icon, x + 8, y + (h - 56) / 2, 56)
    d.text(x + 74, y + h / 2 - 5, s["title"], 20, 700, "text", box=box)
    d.text(x + 74, y + h / 2 + 20, s["lines"][0], 17, 400, "text2", box=box)


def landscape(theme):
    d = new_page(theme)
    top, mb = 150, 828  # the map

    # ---- zones: outside AWS, the edge, the Region with its VPC
    lx, lw = X0, 260
    frame(d, lx, top, lw, 128, "slate", True, 0.04)
    d.text(lx + 16, top + 31, T["out"], 19, 700, "muted")
    ey0 = top + 142
    card(d, lx, ey0, lw, mb - ey0)
    d.icon(REGION, lx + 14, ey0 + 10, 28)
    d.text(lx + 50, ey0 + 31, T["edge"], 19, 700, "text")
    rx0 = lx + lw + 12
    card(d, rx0, top, X1 - rx0, mb - top)
    d.icon(REGION, rx0 + 14, top + 10, 28)
    d.text(rx0 + 50, top + 31, T["region"], 19, 700, "text")
    qw = 264  # the column of Regional services
    qx = X1 - 14 - qw
    ex, ey = rx0 + 14, top + 48
    ew, eh = qx - 28 - ex, mb - 14 - (top + 48)
    frame(d, ex, ey, ew, eh, "slate", True, 0.05)
    hx = ex + 14
    d.icon(VPC, hx, ey + 8, 30)
    d.text(hx + 38, ey + 30, T["vpc"][0], 20, 700, "text")
    hx += 38 + rw(T["vpc"][0], 20, 700) + 20
    d.icon(ECS, hx, ey + 8, 30)
    d.text(hx + 38, ey + 30, T["vpc"][1], 20, 700, "text")
    d.text(hx + 38 + rw(T["vpc"][1], 20, 700) + 14, ey + 30, T["vpc"][2], 16, 400, "muted")

    # ---- outside AWS and the edge
    c1, c1w = lx + 14, lw - 28
    actor(d, c1, top + 44, c1w, 72, T["user"], USERS)
    cfy, fny, cgy = ey0 + 48, ey0 + 192, ey0 + 336
    comp(d, c1, cfy, c1w, 116, T["cf"], icon=CF)
    comp(d, c1, fny, c1w, 116, T["edgefn"], icon=LAMBDA)
    comp(d, c1, cgy, c1w, 140, T["cognito"], icon=COGNITO)

    # ---- the VPC: the load balancer and the page on the left
    cy0 = ey + 54  # the cards of the VPC start here
    ax, aw = ex + 14, 212
    alh = 180
    comp(d, ax, cy0, aw, alh, T["alb"], icon=ELB, isz=32, mark=(T["pub"], PUB))
    wy = cy0 + alh + 28
    comp(d, ax, wy, aw, 204, T["web"], icon=SVC, isz=32, mark=(T["priv"], PRIV))

    # ---- the api service: the steps of the cycle run inside it
    dw = 262
    dx = ex + ew - 14 - dw
    fx = ax + aw + 34
    fw_, fh = dx - 52 - fx, mb - 28 - cy0
    d.rect(fx, cy0, fw_, fh, rx=14, fill="orangeF", fo=0.05, stroke="orange", sw=1.6)
    d.icon(SVC, fx + 14, cy0 + 8, 30)
    d.text(fx + 52, cy0 + 30, T["api"][0], 20, 700, "text")
    subnet_mark(d, fx + 52 + rw(T["api"][0], 20, 700) + 12, cy0 + 23, T["priv"], PRIV)
    rcw = cw(T["api"][2], 16) + 18
    code_chip(d, fx + fw_ - 14 - rcw, cy0 + 8, T["api"][2], 16, h=30, pad=9)
    d.text(fx + fw_ - 14 - rcw - 10, cy0 + 29, T["api"][1], 16, 700, "muted", "end")
    sx, g = fx + 14, 20
    sw_ = (fw_ - 28 - g) / 2
    s2 = sx + sw_ + g
    ya, ha, hb = cy0 + 48, 136, 160
    yb = ya + ha + 16
    yc = yb + hb + 16
    # 1: define, with the suggestion that may come before it, in one card of two halves
    full = (sx, ya, 2 * sw_ + g, ha)
    d.rect(*full, rx=12, fill="panel", stroke="line2", sw=1.3)
    step(d, sx, ya, sw_, ha, T["define"], num=1, box=full, plate=False)
    step(d, s2, ya, sw_, ha, T["suggest"], tcolor=ONCE, box=full, plate=False)
    step(d, sx, yb, sw_, hb, T["share"], num=3)
    step(d, s2, yb, sw_, hb, T["onto"], num=4)
    step(d, s2, yc, sw_, hb, T["data"], num=5)
    step(d, sx, yc, sw_, hb, T["regress"], num=6)

    # ---- the two databases
    auy, auh = cy0 + 98, 270
    ney = auy + auh + 24
    comp(d, dx, auy, dw, auh, T["aurora"], icon=AURORA, num=2, color="yellow", isz=32)
    comp(d, dx, ney, dw, 148, T["neptune"], icon=NEPTUNE, color="yellow", isz=32)

    # ---- Regional services outside the VPC
    comp(d, qx, cy0, qw, 250, T["bedrock"], icon=BEDROCK)
    comp(d, qx, cy0 + 268, qw, 98, T["secrets"], icon=SECRETS, isz=20, tsize=18)
    comp(d, qx, cy0 + 384, qw, 98, T["ecr"], icon=ECR, isz=20, tsize=18)

    # ---- the paths
    # every request: the browser, CloudFront with its viewer-request function, the load balancer
    ux = c1 + c1w - 44
    d.arrow([(ux, top + 116), (ux, cfy - 4)], color=EACH, sw=2.2)
    d.arrow([(c1 + 58, cfy + 116), (c1 + 58, fny - 4)], color=EACH, sw=2.2)
    d.arrow([(c1 + 58, fny + 116), (c1 + 58, cgy - 4)], color=ONCE, sw=2.2)
    d.arrow([(c1 + c1w, cfy + 50), (ax - 4, cfy + 50)], color=EACH, sw=2.2)
    d.arrow([(ax + aw, cy0 + 68), (fx - 4, cy0 + 68)], color=EACH, sw=2.2)
    d.arrow([(ax + aw / 2, cy0 + alh), (ax + aw / 2, wy - 4)], color=EACH, sw=2.2)
    # the order of the steps inside the api service: 1, 3, 4, 5, 6
    xr = sx + 2 * sw_ + g  # the right edge of the step cards
    m1, m2 = sx + sw_ / 2, s2 + sw_ / 2
    d.arrow([(m1, ya + ha), (m1, yb - 3)], color=EACH, sw=2.2)
    d.arrow([(sx + sw_, yb + 80), (s2 - 3, yb + 80)], color=EACH, sw=2.2)
    d.arrow([(m2, yb + hb), (m2, yc - 3)], color=EACH, sw=2.2)
    d.arrow([(s2, yc + 80), (sx + sw_ + 3, yc + 80)], color=EACH, sw=2.2)
    # 2: the record in Aurora; 5: the read-only query on Neptune
    d.arrow([(xr, ya + 104), (dx - 4, ya + 104)], color=EACH, sw=2.2)
    d.arrow([(xr, yc + 80), (dx - 4, yc + 80)], color=EACH, sw=2.2)
    # now and then: the suggestion asks Bedrock through the interface endpoint
    by = ya + 24
    d.arrow([(xr, by), (qx - 4, by)], color=ONCE, sw=2.2)
    gate(d, dx + dw, by, T["ifce"])

    # ---- the three panels
    y2, gp = mb + 16, 16
    w3 = (W - 2 * gp) / 3
    for i, (title, items) in enumerate(T["panels"]):
        panel(d, X0 + i * (w3 + gp), y2, w3, 1044 - y2, title, items)
    return d.svg()
