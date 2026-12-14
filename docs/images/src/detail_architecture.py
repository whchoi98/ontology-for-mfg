"""Detailed architecture of ontology-for-mfg: one chat turn from the browser to a graph-grounded answer.

Draws docs/images/architecture-detail-{ko,en}-{dark,light}.{svg,png}, the figure in README.md.
Every value comes from the CDK stacks (infra-cdk/lib/*.ts), ADR-013, the loader log of 2026-12-14
and read-only describe calls on the account; sources.md next to this file lists each one.
When a stack, a task size or a measured value changes, change T_KO and T_EN here and rebuild.

Text: T_KO and T_EN hold the same keys, and FIG_LANG=en picks the English set, so one module
gives both figures. Colors: slate for neutral frames, network elements and the paths taken now
and then, orange for the path every chat turn repeats and for key numbers, yellow for storage.
No environment identifier (account ID, ARN, resource name) goes into the figure.

Rebuild: this module needs infokit.py and buildkit.py of the aws-infographic skill (and its AWS
icon bundle) in the same folder, plus the NanumSquareOTF and D2Coding fonts.
    python buildkit.py build detail_architecture:architecture-detail-ko
    FIG_LANG=en python buildkit.py build detail_architecture:architecture-detail-en
The files land in build/ as <name>_16x9_{dark,light}.{svg,png}; copy them to docs/images/ as
architecture-detail-<lang>-<theme>.<ext>.
"""

import os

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
LANG = os.environ.get("FIG_LANG", "ko")  # "ko" or "en"

# The neutral color of frames, network elements and the occasional path. A new color needs both themes and its F twin.
THEMES["dark"].update(slate="#A6ABBE", slateF="#A6ABBE")
THEMES["light"].update(slate="#5F6B7A", slateF="#8A94A2")

USER = "pictogram/user-desktop"
CF = "service/Amazon-CloudFront"
LAMBDA = "service/AWS-Lambda"
COGNITO = "service/Amazon-Cognito"
ELB = "service/Elastic-Load-Balancing"
NAT = "resource/Amazon-VPC_NAT-Gateway"
VPCE = "resource/Amazon-VPC_Endpoints"
ECS = "service/Amazon-Elastic-Container-Service"
SVC = "resource/Amazon-Elastic-Container-Service_Service"
TASK = "resource/Amazon-Elastic-Container-Service_Task"
AURORA = "service/Amazon-Aurora"
NEPTUNE = "service/Amazon-Neptune"
BEDROCK = "service/Amazon-Bedrock"
AOSS = "service/Amazon-OpenSearch-Service"
CWATCH = "service/Amazon-CloudWatch"
ECR = "service/Amazon-Elastic-Container-Registry"
REGION = "group/Region_32"
VPC = "group/Virtual-private-cloud-VPC_32"
PUB = "group/Public-subnet_32"
PRIV = "group/Private-subnet_32"

T_KO = dict(
    title="ontology-for-mfg의 상세 아키텍처: 브라우저 요청에서 그래프 근거 답변까지",
    sub_en="One chat turn across six CDK stacks",
    sub_ko="주황 화살표는 채팅 한 턴마다 반복되는 경로(번호 순서), 회색 화살표는 로그인과 적재처럼 가끔 하는 경로",
    note="응답 시간은 2026-10-26 VPC 안 측정, 그래프 건수는 2026-10-25 적재, 색인 건수와 적재 시간은 2026-12-14 loader 로그, 구성은 CDK 코드와 계정 조회, 요금은 서울 리전 단가, 부하 시험은 하지 않음",
    out="AWS 밖",
    user=dict(title="사용자 브라우저", lines=["HTTPS, 사용자 지정 도메인"]),
    edge="엣지 (us-east-1)",
    region=("서울 리전 (ap-northeast-2)", "CDK 스택 6개, edge 스택만 us-east-1"),
    cf=dict(
        title="CloudFront",
        lines=[
            "사용자 지정 도메인, ACM 인증서",
            "캐시와 압축 끔: SSE를 그대로 전달",
            "원본 요청에 확인 헤더 추가",
        ],
    ),
    edgefn=dict(
        title="Lambda@Edge", lines=["viewer-request, Node.js 22", "로그인 쿠키가 없으면 302"]
    ),
    cognito=dict(
        title="Cognito 사용자 풀",
        lines=["Hosted UI, 인증 코드 방식", "그룹 6개, 직접 가입 불가", "ID 토큰은 api가 검증"],
    ),
    vpc=("VPC", "ECS Fargate 클러스터", "자매 프로젝트와 공유, 가용 영역 2개"),
    pub="퍼블릭 서브넷",
    priv="프라이빗 서브넷",
    alb=dict(
        title="ALB",
        chip="HTTP :80",
        lines=[
            "인터넷 연결형, 가용 영역 2개",
            "CloudFront 접두사 목록만 허용",
            "확인 헤더가 맞을 때만 전달, 아니면 403",
            "/api/*는 api, 그 외는 web",
        ],
    ),
    nat=dict(
        title="NAT 게이트웨이 2개", lines=["Cognito 토큰 교환, JWKS 조회"], value="GB당 0.059 USD"
    ),
    vpce=dict(
        title="VPC 엔드포인트",
        lines=["인터페이스: Bedrock, ECR, Logs, Secrets Manager, STS", "게이트웨이: S3"],
    ),
    api=dict(
        title="api 서비스",
        chip="FastAPI, :8000",
        lines=[
            "작업 2개, 1 vCPU, 2 GB, ARM64",
            "채팅과 8D는 SSE 스트림",
            "읽기 전용 Cypher, 100행과 32 KB",
        ],
        value="첫 진행 문장 2.1초 (적용 전 17.1초)",
    ),
    web=dict(
        title="web 서비스",
        lines=[
            "Next.js 16, 포트 3000",
            "작업 2개, 0.5 vCPU, 1 GB, ARM64",
            "시나리오 12개, 객체 탐색, 운영 콘솔",
        ],
    ),
    loader=dict(
        title="loader 작업",
        right="필요할 때만",
        lines=[
            "1 vCPU, 2 GB, ARM64",
            "스키마, 그래프, 색인 중 지정한 단계만",
            "그래프 단계는 전체 삭제 뒤 재적재",
        ],
    ),
    aurora=dict(
        title="Aurora PostgreSQL",
        chip="mfg_docs (jsonb), :5432",
        lines=["Serverless v2, 0.5~2 ACU", "역량 질문과 지표 정의 저장"],
    ),
    neptune=dict(
        title="Neptune",
        chip="openCypher, :8182",
        lines=[
            "Serverless 1~8 NCU, 엔진 1.4.8.1",
            "IAM 인증, api 역할은 읽기만",
            "클래스 22개, 관계 27종",
        ],
        value="노드 10,844개, 간선 31,119개",
    ),
    bedrock=dict(
        title="Bedrock",
        chip="claude-sonnet-5-5",
        lines=[
            "Converse 스트림과 도구 호출 반복",
            "Guardrails: 질문과 답변 검사",
            "Haiku 5.5: 8D 초안, 후속 질문",
            "Titan Embed v2: 1024차원",
        ],
        value="도구 결과 뒤 답변 시작 약 8초",
    ),
    aoss=dict(
        title="OpenSearch Serverless",
        chip="VECTORSEARCH",
        lines=["BM25와 k-NN을 RRF로 결합", "진입 클래스 15개, 노드마다 문서 1개"],
        value="문서 4,370개, 재적재 72초",
    ),
    cwatch=dict(title="CloudWatch", lines=["로그 1개월, 경보 6개, 대시보드 1개"]),
    ecr=dict(title="ECR, SSM", lines=["변경 불가 태그, 실행 태그는 SSM"]),
    ifce=("인터페이스 엔드포인트", "GB당 0.01 USD"),
    osvpce="OpenSearch VPC 엔드포인트",
    reindex="색인 재생성",
    panels=[
        (
            "장애 뒤의 경로",
            [
                "Neptune, OpenSearch, Bedrock 연결 실패 시 합성 데이터로 응답",
                "Bedrock 호출이 25초를 넘으면 정해진 문안으로 대체",
                "Aurora 연결 실패 시 정의를 메모리에 보관하고 화면에 표시",
                "헬스 체크에 실패한 배포는 이전 작업 정의로 자동 복귀",
            ],
        ),
        (
            "네트워크 경로와 요금",
            [
                "CloudFront에서 ALB까지 HTTP 80, ALB 응답은 전송 요금 없음",
                "Bedrock은 인터페이스 엔드포인트 경유, GB당 0.01 USD",
                "Cognito 요청은 NAT 게이트웨이 경유, GB당 0.059 USD",
                "Neptune과 Aurora는 api 보안 그룹의 연결만 허용",
            ],
        ),
        (
            "비용과 사고를 막는 장치",
            [
                "api 역할은 Neptune 읽기 권한만, 쓰기 Cypher는 실행 전 거부",
                "Guardrails가 질문은 호출 전에, 답변은 스트림 뒤에 검사",
                "이미지 태그는 변경 불가, 롤백은 SSM 태그를 이전 값으로 교체",
                "Neptune 1~8 NCU, Aurora 0.5~2 ACU 범위에서만 확장",
            ],
        ),
    ],
)

T_EN = dict(
    title="ontology-for-mfg in detail: from a browser request to a graph-grounded answer",
    sub_en="One chat turn across six CDK stacks",
    sub_ko="Orange arrows: the path every chat turn repeats, in number order. Gray arrows: sign-in and data loads",
    note="Latency measured in the VPC on 2026-10-26; graph size from the 2026-10-25 load; index size and load time from the 2026-12-14 loader log; layout from the CDK code and the account; Seoul prices; no load test",
    out="Outside AWS",
    user=dict(title="User's browser", lines=["HTTPS, custom domain"]),
    edge="Edge (us-east-1)",
    region=("Seoul Region (ap-northeast-2)", "6 CDK stacks, only the edge stack in us-east-1"),
    cf=dict(
        title="CloudFront",
        lines=[
            "Custom domain, ACM certificate",
            "No cache, no compression (SSE)",
            "Adds an origin verify header",
        ],
    ),
    edgefn=dict(
        title="Lambda@Edge", lines=["viewer-request, Node.js 22", "No sign-in cookie: 302"]
    ),
    cognito=dict(
        title="Cognito user pool",
        lines=[
            "Hosted UI, authorization code",
            "6 groups, no self sign-up",
            "The api verifies the ID token",
        ],
    ),
    vpc=("VPC", "ECS Fargate cluster", "Shared with a sister project, 2 Availability Zones"),
    pub="Public subnet",
    priv="Private subnet",
    alb=dict(
        title="ALB",
        chip="HTTP :80",
        lines=[
            "Internet-facing, 2 AZs",
            "CloudFront prefix list only",
            "Verify header, else 403",
            "/api/* to api, rest to web",
        ],
    ),
    nat=dict(title="2 NAT gateways", lines=["Cognito tokens and JWKS"], value="0.059 USD per GB"),
    vpce=dict(
        title="VPC endpoints",
        lines=["Interface: Bedrock, ECR, Logs, Secrets Manager, STS", "Gateway: S3"],
    ),
    api=dict(
        title="api service",
        chip="FastAPI, :8000",
        lines=[
            "2 tasks, 1 vCPU, 2 GB, ARM64",
            "Chat and 8D stream over SSE",
            "Read-only Cypher, 100 rows, 32 KB",
        ],
        value="First note at 2.1 s (was 17.1 s)",
    ),
    web=dict(
        title="web service",
        lines=[
            "Next.js 16, port 3000",
            "2 tasks, 0.5 vCPU, 1 GB, ARM64",
            "12 scenarios, object explorer, ops",
        ],
    ),
    loader=dict(
        title="loader task",
        right="On demand",
        lines=[
            "1 vCPU, 2 GB, ARM64",
            "Runs only the steps it is given",
            "The graph step empties, then reloads",
        ],
    ),
    aurora=dict(
        title="Aurora PostgreSQL",
        chip="mfg_docs (jsonb), :5432",
        lines=["Serverless v2, 0.5 to 2 ACU", "Competency questions, metrics"],
    ),
    neptune=dict(
        title="Neptune",
        chip="openCypher, :8182",
        lines=[
            "Serverless, 1 to 8 NCU, engine 1.4.8.1",
            "IAM auth, read-only role for the api",
            "22 classes, 27 relationship types",
        ],
        value="10,844 nodes, 31,119 edges",
    ),
    bedrock=dict(
        title="Bedrock",
        chip="claude-sonnet-5-5",
        lines=[
            "Converse stream with a tool loop",
            "Guardrails: question and answer",
            "Haiku 5.5: 8D draft, follow-ups",
            "Titan Embed v2: 1024-d vectors",
        ],
        value="Answer starts 8 s after tool results",
    ),
    aoss=dict(
        title="OpenSearch Serverless",
        chip="VECTORSEARCH",
        lines=["BM25 and k-NN, fused by RRF", "15 entry classes, 1 document each"],
        value="4,370 documents, reloaded in 72 s",
    ),
    cwatch=dict(title="CloudWatch", lines=["1-month logs, 6 alarms, dashboard"]),
    ecr=dict(title="ECR, SSM", lines=["Immutable tags, running tag in SSM"]),
    ifce=("Interface endpoint", "0.01 USD per GB"),
    osvpce="OpenSearch VPC endpoint",
    reindex="Index rebuild",
    panels=[
        (
            "The path after a failure",
            [
                "No Neptune, OpenSearch or Bedrock: a flagged synthetic answer",
                "A Bedrock call over 25 s is replaced by a fixed template",
                "No Aurora: definitions stay in memory, and the page says so",
                "A deploy failing health checks returns to the last task definition",
            ],
        ),
        (
            "Network paths and charges",
            [
                "CloudFront to ALB on HTTP 80, no transfer charge on responses",
                "Bedrock through an interface endpoint: 0.01 USD per GB",
                "Cognito requests through a NAT gateway: 0.059 USD per GB",
                "Neptune and Aurora admit only the api security group",
            ],
        ),
        (
            "Guards against cost and accidents",
            [
                "Read-only Neptune role, and write Cypher is refused before it runs",
                "Guardrails check the question before the call, the answer after it",
                "Immutable image tags, a rollback puts the earlier tag back in SSM",
                "Neptune scales within 1 to 8 NCU, Aurora 0.5 to 2 ACU",
            ],
        ),
    ],
)

T = T_EN if LANG == "en" else T_KO

ONCE = "slate"  # sign-in and data loads
EACH = "orange"  # repeated on every chat turn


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


def comp(
    d, x, y, w, h, s, icon=None, num=None, color=None, isz=38, tsize=20, ssize=17, tag_icon=None
):
    """A component card: icon and title on the first row, then a code chip, wrapped lines and a measured value.

    s["tag"] is a neutral mark after the title (the subnet), with the official group icon tag_icon before it.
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
    ty = y + 12 + isz / 2 + tsize * 0.36
    d.text(tx, ty, s["title"], tsize, 700, "text", box=box)
    if s.get("tag"):
        subnet_mark(
            d, tx + rw(s["title"], tsize, 700) + 12, y + 12 + isz / 2, s["tag"], tag_icon, box=box
        )
    if s.get("right"):
        d.text(x + w - 16, ty, s["right"], ssize, 700, EACH if color else ONCE, "end", box=box)
    cy = y + 12 + isz + 8
    if s.get("chip"):
        code_chip(d, x + 16, cy, s["chip"], 16, h=30, pad=9, box=box)
        cy += 38
    for entry in s.get("lines", ()):
        for ln in lines_of(entry, ssize, w - 32):
            d.text(x + 16, cy + ssize, ln, ssize, 400, "text2", box=box)
            cy += 24
    if s.get("value"):
        d.text(
            x + 16,
            cy + ssize + 2,
            s["value"],
            ssize,
            700,
            "yellow" if color == "yellow" else EACH,
            box=box,
        )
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
    lx, lw = X0, 320
    frame(d, lx, top, lw, 128, "slate", True, 0.04)
    d.text(lx + 16, top + 31, T["out"], 19, 700, "muted")
    ey0 = top + 142
    card(d, lx, ey0, lw, mb - ey0)
    d.icon(REGION, lx + 14, ey0 + 10, 28)
    d.text(lx + 50, ey0 + 31, T["edge"], 19, 700, "text")
    rx0 = lx + lw + 14
    card(d, rx0, top, X1 - rx0, mb - top)
    d.icon(REGION, rx0 + 14, top + 10, 28)
    d.text(rx0 + 50, top + 31, T["region"][0], 19, 700, "text")
    d.text(rx0 + 50 + rw(T["region"][0], 19, 700) + 14, top + 31, T["region"][1], 16, 400, "muted")
    ex, ey, ew = rx0 + 14, top + 48, 1104
    eh = mb - 14 - ey
    frame(d, ex, ey, ew, eh, "slate", True, 0.05)
    hx = ex + 14
    d.icon(VPC, hx, ey + 8, 30)
    d.text(hx + 38, ey + 30, T["vpc"][0], 20, 700, "text")
    hx += 38 + rw(T["vpc"][0], 20, 700) + 20
    d.icon(ECS, hx, ey + 8, 30)
    d.text(hx + 38, ey + 30, T["vpc"][1], 20, 700, "text")
    d.text(hx + 38 + rw(T["vpc"][1], 20, 700) + 14, ey + 30, T["vpc"][2], 16, 400, "muted")
    sy = ey + 48  # the subnets start here
    pubx, pubw = ex + 14, 300
    frame(d, pubx, sy, pubw, 406, "slate", False, 0.04, 1.1)
    subnet_mark(d, pubx + 14, sy + 20, T["pub"], PUB, size=16, h=26)
    prx = pubx + pubw + 14
    prw = ex + ew - 14 - prx
    frame(d, prx, sy, prw, mb - 28 - sy, "slate", False, 0.04, 1.1)
    subnet_mark(d, prx + 14, sy + 20, T["priv"], PRIV, size=16, h=26)

    # ---- outside AWS and the edge
    c1, c1w = lx + 14, lw - 28
    actor(d, c1, top + 44, c1w, 72, T["user"], USER)
    cfy, fny, cgy = ey0 + 48, ey0 + 222, ey0 + 372
    cfh = 140
    comp(d, c1, cfy, c1w, cfh, T["cf"], icon=CF, num=1)
    comp(d, c1, fny, c1w, 116, T["edgefn"], icon=LAMBDA)
    comp(d, c1, cgy, c1w, 140, T["cognito"], icon=COGNITO)

    # ---- the public subnet: the load balancer and the way out
    ax, aw = pubx + 14, pubw - 28
    ay = sy + 42
    comp(d, ax, ay, aw, 226, T["alb"], icon=ELB, num=2)
    comp(d, ax, ay + 240, aw, 110, T["nat"], icon=NAT, isz=24, tsize=18)
    comp(
        d,
        pubx,
        sy + 420,
        pubw,
        mb - 28 - sy - 420,
        T["vpce"],
        icon=VPCE,
        isz=24,
        tsize=18,
        ssize=16,
    )

    # ---- the private subnets: the Fargate tasks and the two databases
    sx, sw_ = prx + 14, 330
    comp(d, sx, ay, sw_, 198, T["api"], icon=SVC, num=4, color="orange", isz=32)
    wy = ay + 212
    comp(d, sx, wy, sw_, 134, T["web"], icon=SVC, num=3, isz=32)
    ly = wy + 148
    comp(d, sx, ly, sw_, 134, T["loader"], icon=TASK, isz=32)
    dx = sx + sw_ + 70
    dw = prx + prw - 14 - dx
    auy, ney = ay + 52, ay + 244
    comp(d, dx, auy, dw, 148, T["aurora"], icon=AURORA, num=6, color="yellow", isz=32)
    comp(d, dx, ney, dw, 198, T["neptune"], icon=NEPTUNE, num=7, color="yellow", isz=32)

    # ---- Regional services outside the VPC
    qx = ex + ew + 38
    qw = X1 - 14 - qx
    comp(d, qx, top + 56, qw, 228, T["bedrock"], icon=BEDROCK, num=5)
    comp(d, qx, top + 296, qw, 76, T["cwatch"], icon=CWATCH, isz=20, tsize=18)
    comp(d, qx, top + 384, qw, 76, T["ecr"], icon=ECR, isz=20, tsize=18)
    oy = top + 472
    comp(d, qx, oy, qw, 180, T["aoss"], icon=AOSS, num=8, color="yellow")

    # ---- the paths
    # 1: the browser to CloudFront; every request passes the viewer-request function
    ux = c1 + c1w - 44
    d.arrow([(ux, top + 116), (ux, cfy - 4)], color=EACH, sw=2.2)
    d.arrow([(c1 + 58, cfy + cfh), (c1 + 58, fny - 4)], color=EACH, sw=2.2)
    d.arrow([(c1 + 58, fny + 116), (c1 + 58, cgy - 4)], color=ONCE, sw=2.2)
    # 2: CloudFront to the load balancer, 3 and 4: the load balancer to the two services
    d.arrow([(c1 + c1w, ay + 112), (ax - 4, ay + 112)], color=EACH, sw=2.2)
    d.arrow([(ax + aw, ay + 72), (sx - 4, ay + 72)], color=EACH, sw=2.2)
    d.arrow([(ax + aw, wy + 20), (sx - 4, wy + 20)], color=EACH, sw=2.2)
    # 5: the api to Bedrock through the interface endpoint
    by = ay + 24
    d.arrow([(sx + sw_, by), (qx - 4, by)], color=EACH, sw=2.2)
    g0 = gate(d, dx + dw, by, T["ifce"][0])
    d.text(g0 - 10, by - 9, T["ifce"][1], 16, 700, EACH, "end")
    # 6, 7: the api to Aurora and Neptune
    d.arrow([(sx + sw_, auy + 60), (dx - 4, auy + 60)], color=EACH, sw=2.2)
    d.arrow(
        [
            (sx + sw_, ay + 178),
            (sx + sw_ + 24, ay + 178),
            (sx + sw_ + 24, ney + 88),
            (dx - 4, ney + 88),
        ],
        color=EACH,
        sw=2.2,
    )
    # 8: the api to OpenSearch Serverless, between the two databases and out of the VPC
    my = (auy + 148 + ney) / 2
    vx = ex + ew + 16
    d.arrow(
        [
            (sx + sw_, ay + 152),
            (sx + sw_ + 48, ay + 152),
            (sx + sw_ + 48, my),
            (vx, my),
            (vx, oy + 68),
            (qx - 4, oy + 68),
        ],
        color=EACH,
        sw=2.2,
        r=8,
    )
    gate(d, dx + dw, my, T["osvpce"])
    # the loader, now and then: the graph, and the search index with its embeddings
    d.arrow([(sx + sw_, ly + 52), (dx - 4, ly + 52)], color=ONCE, sw=2.2)
    gy = ly + 114
    d.arrow([(sx + sw_, gy), (qx - 4, gy)], color=ONCE, sw=2.2)
    d.text(dx, gy - 9, T["reindex"], 15, 700, "muted")

    # ---- the three panels
    y2, g = mb + 16, 16
    w3 = (W - 2 * g) / 3
    for i, (title, items) in enumerate(T["panels"]):
        panel(d, X0 + i * (w3 + g), y2, w3, 1044 - y2, title, items)
    return d.svg()
