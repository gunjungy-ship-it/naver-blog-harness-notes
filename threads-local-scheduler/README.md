# Threads / 네이버 블로그 초안 스케줄러

Cloudflare Workers, D1, Wrangler로 Threads와 네이버 블로그의 검토용 초안을 관리합니다.

**현재 자동 검색과 자동 발행은 모두 비활성화되어 있습니다.** Cron 설정은 오전 9시(KST)이지만 활성화된 게시 작업은 없습니다. 네이버 Search API 이용약관의 검색 결과 저장·가공·AI 활용 제한과 API 이관 조건을 먼저 확인해야 합니다. 확인 없이 `ENABLE_NAVER_RESEARCH`를 켜거나 Search API 결과를 D1에 저장·재게시하지 마세요.

> **중요:** 네이버 블로그 공식 글쓰기 API는 확인되지 않았으므로 자동 발행하지 않습니다. Worker는 출처 링크가 있는 검토용 초안을 D1에 저장합니다. 실제 방문·시음 경험을 주장하는 내용은 직접 확인한 후 사람이 게시해야 합니다.

## 매일 카페·커피 초안 생성

### 사용 데이터

- 네이버 블로그 검색 API: 검색어별 최근 블로그 결과, 제목, 요약, 링크, 작성일
- 네이버 뉴스 검색 API: 검색어별 뉴스 결과 및 원문 링크
- 네이버 데이터랩 검색어 트렌드 API: 지정한 검색어 그룹의 상대 검색 관심 추이
- D1 기본 검색어: 천안 카페, 불당동 카페, 천안 커피, 블론드 블랙 글레이즈드 라떼, 카페 신메뉴, 커피 신메뉴

발행 뒤 초안에는 출처 URL이 포함됩니다. 네이버 검색 API 정책을 준수해 검색 결과를 통째로 복사하거나 출처 없이 재게시하지 말고, 출처는 편집 참고로 사용하며 필요한 범위에서 짧게 요약하세요.

데이터랩 값은 **상대 검색 관심 지수**이며 판매량, 인기 순위, 방문자 수가 아닙니다. 검색 결과 요약은 사실 검증을 대신하지 않습니다. 초안에 출처 URL을 기록하므로 게시 전에 원문을 확인하세요.

### API 이용 조건

네이버 개발자센터 등록 화면에 표시된 2026년 약관에는 Search API 결과의 저장·가공 및 AI 활용 제한과 API HUB 이관 안내가 있습니다. 실제 적용 약관과 허용 범위를 확인하기 전에는 키를 설정해 이 프로젝트의 검색 기능을 활성화하지 마세요. API 키는 게시 권한이 아닙니다.

```powershell
Set-Location 'C:\Users\충남TP05\AppData\Local\Cline\threads-local-scheduler'
wrangler.cmd secret put NAVER_CLIENT_ID
wrangler.cmd secret put NAVER_CLIENT_SECRET
```

키가 있어도 별도 `ENABLE_NAVER_RESEARCH=true` 설정이 없으면 Worker는 검색하지 않습니다. 현재 Worker secret은 설정되지 않았습니다.

### 스케줄

`wrangler.jsonc`의 `0 0 * * *`은 UTC 자정이며 한국 시간 오전 9시입니다. 현재는 Cron 이벤트를 받아도 기능이 비활성화돼 있어 검색이나 게시를 하지 않습니다.

### 발행 대기열 기반 (미연결)

`src/blog-delivery.js`와 `migrations/0006_blog_delivery.sql`은 발행 실행기를 연결하기 위한 기반입니다. 승인된 제목·본문의 SHA-256 해시를 기록하고, 원자적으로 예약 건을 선점하며, 발행 결과가 불확실하면 `uncertain`으로 남겨 중복 재시도를 막습니다. 이 기반은 현재 Cron이나 브라우저에 연결되어 있지 않습니다. 자동 발행을 실제로 켜려면 발행 대상·인증된 브라우저 세션·안전한 실행기·승인/복구 절차가 별도로 필요합니다.

에고브라우저의 기존 로그인은 Cloudflare Browser Run 세션과 별개입니다. 자동 발행 실행기가 준비되더라도 네이버 로그인과 보안 확인은 사용자가 직접 해야 하며, 로그인 만료·편집기 변경·CAPTCHA 또는 발행 응답 유실 시 중단될 수 있습니다. Browser Run 사용량에는 Cloudflare 요금 및 제한이 적용될 수 있습니다.

### 저장 위치와 상태

- `cafe_coffee_topics`: 관심 키워드 목록
- `cafe_coffee_sources`: 해당 일자에 수집한 검색 결과와 원문 링크
- `cafe_coffee_generation_runs`: 날짜별 실행 상태, 키워드, 결과 수, 오류
- `naver_blog_drafts`: 만들어진 블로그 초안 (`draft` 상태)

초안 확인은 Cloudflare Access 보호 도메인 또는 로컬 화면에서 합니다. 공개 `workers.dev` 주소는 비공개 데이터 노출 방지를 위해 차단되어 있습니다. API 접근을 위한 본인 소유 도메인과 Cloudflare Access 설정이 필요합니다.

## 로컬 개발

```powershell
Set-Location 'C:\Users\충남TP05\AppData\Local\Cline\threads-local-scheduler'
npm.cmd run db:local
npm.cmd run dev
```

로컬 Worker에서 API를 시험할 수 있습니다. 외부 네이버 API 호출은 유효한 키가 있어야 합니다. 배포된 Cron은 로컬 `wrangler dev`에서 자동 실행되지 않습니다.

## Cloudflare 배포

```powershell
npm.cmd run db:remote
wrangler.cmd deploy
```

현재 Worker/D1은 기존 Cloudflare 계정의 `threads-posts` 데이터베이스를 사용합니다. 공개 배포 전에 Cloudflare Access와 사용자 인증을 구성하세요.

## 검사

```powershell
npm.cmd test
wrangler.cmd deploy --dry-run
```

## 네이버 API 참고

- [네이버 블로그 검색 API](https://developers.naver.com/docs/serviceapi/search/blog/blog.md)
- [네이버 뉴스 검색 API](https://developers.naver.com/docs/serviceapi/search/news/news.md)
- [네이버 데이터랩 검색어 트렌드 API](https://developers.naver.com/docs/serviceapi/datalab/search/search.md)
- [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)