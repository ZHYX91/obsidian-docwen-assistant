# DocWen Assistant

[English](../../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja-JP.md) · [한국어](README.ko-KR.md) · [Deutsch](README.de-DE.md) · [Français](README.fr-FR.md) · [Español](README.es-ES.md) · [Português (Brasil)](README.pt-BR.md) · [Русский](README.ru-RU.md) · [Tiếng Việt](README.vi-VN.md) · [العربية](README.ar.md)

DocWen Assistant는 Obsidian을 로컬 [DocWen](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.ko-KR.md)에 연결합니다. Windows 또는 Linux, Obsidian 1.12.7 이상, 안정적인 DocWen 0.23.0 (Windows) / 0.17.0 (Linux) 이상 버전이 필요합니다.

> **DocWen 본체가 필요합니다.** [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97)에서 호환 버전을 설치하거나 [DocWen Releases](https://github.com/ZHYX91/docwen/releases)의 휴대용 ZIP을 완전히 압축 해제하세요.

## 요구 사항 및 호환성

Windows 또는 Linux용 Obsidian 데스크톱 1.12.7 이상이 필요합니다. Linux에서는 Word나 Excel 파일 하나만 내보낼 때도 x64 환경과 결과를 안전하게 저장할 수 있는 파일 시스템이 필요합니다.

Windows Store 버전은 `docwen.exe` 별칭으로 자동 감지합니다. 수동으로 연결할 때는 압축을 푼 폴더나 실행 파일(Windows: `DocWen.exe` / `DocWenCLI.exe`, Linux: `DocWen` / `DocWenCLI`)을 선택하세요. 연결 검사에서 업데이트를 요구하면 DocWen을 업데이트한 뒤 다시 시도하세요. DocWen 데스크톱 앱은 별도로 열 수 있습니다.

**Markdown을 Word로 내보내려면 Machine 2.1이 필요합니다.** 연결 확인에 성공해도 업데이트가 필요할 수 있습니다. 안내가 나타나면 DocWen을 업데이트한 후 다시 시도하세요.

## 설치

### DocWen과 플러그인 설치

1. Windows에서는 [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97)에서 호환되는 DocWen 0.23.0 이상을 설치하거나 [DocWen Releases](https://github.com/ZHYX91/docwen/releases)의 Windows 패키지를 완전히 압축 해제하세요. Linux x64에서는 같은 페이지의 Linux 패키지를 압축 해제합니다.
2. Obsidian 설정에서 **커뮤니티 플러그인 → 탐색**을 열고 DocWen Assistant를 검색한 다음 **설치**를 선택하세요. 수동 설치는 [플러그인 릴리스](https://github.com/ZHYX91/obsidian-docwen-assistant/releases)에서 `docwen-assistant-x.y.z.zip`을 받은 뒤 `main.js`, `manifest.json`, `styles.css`를 `<Vault>/.obsidian/plugins/docwen-assistant/`에 복사합니다.
3. 수동 설치 후에는 Obsidian을 다시 시작하세요. **커뮤니티 플러그인**에서 DocWen Assistant를 활성화하세요.
4. Windows Store 버전은 자동 감지를 사용할 수 있습니다. Windows 휴대용 버전과 Linux에서는 **설정 → DocWen Assistant → 일반**에서 **설치 위치 직접 선택**을 선택하고 압축을 푼 폴더나 실행 파일을 지정하세요.

**첫 노트를 Word로 내보내기** Markdown 노트와 도우미 사이드바를 엽니다. **Word로 내보내기**를 선택하고 저장 폴더를 지정한 뒤 내보내기를 확인하세요. 해당 폴더에서 DOCX를 열 수 있으며 원본 노트는 그대로 남습니다.

### 업데이트할 때 설정 유지

수동 업데이트에서는 `main.js`, `manifest.json`, `styles.css`만 교체하세요. 설정을 유지하려면 `data.json`을 보관하고, 초기화할 때만 삭제합니다. 폴더 이름은 `docwen-assistant`로 유지하세요.

시작할 때 설정을 변경하지 않습니다. 이전 설정의 변경 사항을 처음 저장하기 전에 현재 보관함의 복구용 사본을 이 기기에 저장하고 확인합니다. 저장할 수 없으면 기존 파일을 유지하고 [복구 절차](../architecture.md#settings-upgrades-and-recovery)를 따르세요.

## 기능

DocWen에서 파일 열기, 출력 폴더를 선택하는 Word/Excel/Markdown 변환, Markdown 제목 번호 추가·제거, 교정 및 **DocWen 연결 확인** 명령을 제공합니다.

## 사용

**현재 파일에서 가능한 작업만 표시됩니다.** 내보내기 명령은 파일 내용과 연결된 DocWen의 지원 기능에 따라 달라집니다. 내보내기는 선택한 폴더에 별도의 출력을 저장하고, 교정은 노트를 바꾸지 않습니다. **제목 번호 추가·제거는 Markdown 원문을 수정합니다.** 저장되지 않은 편집 내용이나 저장된 파일을 확인한 뒤 반영하며, 같은 경로에 여러 편집기가 있어 하나를 확정할 수 없으면 작업을 중단합니다.

리본 아이콘을 누르거나 **DocWen Assistant 사이드바 열기**를 실행하면 사이드바를 열거나 포커스를 옮깁니다. 열린 파일이 없거나 DocWen을 설정하지 않아도 열 수 있습니다.

사이드바는 한 페이지에 작업을 위쪽, 교정을 아래쪽에 표시합니다:

- **작업**은 파일과 DocWen이 지원하는 내보내기 형식과 **DocWen 열기**, **DocWen에서 열기**를 제공합니다. 공간이 충분하면 버튼이 두 열로, 좁은 사이드바에서는 한 열로 배치됩니다. 로컬 파일이 없으면 파일 작업은 비활성화되지만 DocWen은 열 수 있습니다.
- **교정**은 현재 Markdown 노트를 따라갑니다. **교정 시작** 또는 **다시 교정**을 누르면 검사를 실행하고, 실행 중에는 같은 위치에서 취소할 수 있습니다. 정렬 버튼은 옆에 있습니다. 다른 파일 형식은 교정할 수 없습니다.

노트를 바꾸면 표시만 갱신하며 새 교정을 시작하지 않습니다. 저장하지 않은 편집을 포함한 현재 본문과 알려진 교정 설정이 일치할 때만 이전 결과를 다시 사용합니다. 그렇지 않으면 아직 교정하지 않았거나 다시 교정해야 한다고 안내합니다. 다른 노트의 결과가 늦게 도착해도 현재 노트의 표시를 바꾸지 않습니다.

최근 결과는 이 보관함의 용량이 제한된 메모리 캐시에 보관합니다. 사이드바를 닫았다가 다시 열면 복원할 수 있지만, 플러그인을 다시 불러오거나 Obsidian을 재시작하면 지워집니다. 노트나 `data.json`에는 저장하지 않습니다. 사이드바를 닫으면 그 안에서 실행 중인 교정이 취소됩니다. Assistant 밖에서 DocWen 사전이나 설정을 바꿨다면 **다시 교정**을 누르세요. 이러한 변경은 항상 자동으로 감지할 수 있는 것은 아닙니다.

파일을 마우스 오른쪽 버튼으로 클릭한 뒤 **DocWen**을 열면 그 파일에서 사용할 수 있는 내보내기, 교정, 제목 번호 매기기 작업이 표시됩니다. 연결을 확인하려면 명령 팔레트에서 **DocWen 연결 확인**을 선택하세요. 여기서 파일 없이 DocWen을 실행할 수도 있습니다.

템플릿이나 변환 사전 설정이 표시되면 선택한 뒤 출력 폴더를 지정합니다. 원본, 형식, 저장 위치와 이번 작업의 옵션을 확인하고 **내보내기**를 누르세요. 확인 창은 해당 작업에서 가져온 설정을 사용하며, 취소하면 변환을 시작하지 않습니다. DocWen이 단일 DOCX 또는 XLSX를 반환하면 선택한 폴더에 바로 저장합니다. Markdown과 여러 출력은 이미지 및 첨부 파일을 포함하는 별도 결과 폴더에 저장합니다. 완료 알림의 **결과 폴더 열기**로 확인할 수 있습니다. 출력이 있는 폴더가 열립니다. 기존 파일과 폴더는 덮어쓰지 않습니다.

파일 탐색기에서 Markdown 노트를 여러 개 선택하고 마우스 오른쪽 버튼을 눌러 **선택한 노트를 Word 문서 하나로 합치기**를 선택하세요. 서식 파일과 출력 폴더를 선택하면 노트 수에 관계없이 DocWen이 먼저 본문을 분석해 서식 파일에 필요한 이미지와 링크를 찾습니다. Assistant가 참조 대상을 확인하면 노트 순서, 외부 이미지 수, 경고를 검토하세요. 확인하면 DocWen이 DOCX 파일 하나를 만듭니다.

노트 순서는 Obsidian이 정합니다. 변경하려면 취소한 후 노트를 다시 선택하세요. 첫 번째 노트의 값만 서식 파일 필드에 사용합니다. 각 노트의 필드를 유지하려면 노트별로 내보내세요.

## 스크린샷

데스크톱 화면 예시입니다. 교정 예시는 테스트용 노트를 사용합니다.

### 교정 사이드바

줄이나 규칙별로 문제를 검토하고 노트를 다시 쓰지 않은 채 해당 소스 범위로 이동합니다.

![DocWen 교정 사이드바](../assets/docwen-assistant-proofread-en.png)

### 교정 설정

그림에 표시된 **교정** 탭에서 검사 항목을 선택합니다. DocWen 설치 선택과 연결 확인은 별도의 **일반** 탭에 있습니다.

![교정 설정](../assets/docwen-assistant-settings-en.png)

### 파일 내보내기

출력 형식과 설정을 확인하고 결과를 저장할 폴더를 선택합니다.

![DocWen Assistant 기능별 내보내기](../assets/docwen-assistant-export-en.png)

## 설정

Word로 내보내기 전에 **DocWen → 설정 → Markdown 해석**에서 필요한 **입력 확장**을 켜세요. 새 설치에서는 꺼져 있으며, Obsidian 입력 사전 설정으로 관련 확장을 함께 켤 수 있습니다.

| 노트 내용 또는 작업 | DocWen 설정 |
| --- | --- |
| Structural Tables 병합 셀 | Structural Tables 입력 확장 |
| Number Suite 캡션과 상호 참조 | 캡션 및 참조 입력 확장 |
| H7–H9 제목 / 유형별 미주 | 해당 제목 / 미주 입력 확장 |
| Word를 확장 Markdown으로 변환 | **설정 → Markdown 생성**: 해당 출력 확장 |

Number Suite가 설치되지 않아도 Word 내보내기는 Markdown의 해당 문법을 읽습니다. 출력 번호는 DocWen 설정을 따르며 Number Suite의 표시 전용 번호를 복사하지 않습니다. 별도의 제목 번호 추가·제거 명령은 원본 노트를 수정하지만 내보내기는 수정하지 않습니다.

설정은 일반, Markdown으로 변환, Word로 변환, 교정의 네 탭으로 나뉩니다. 각 탭에서 관련 설명을 확인할 수 있습니다. 언어는 기본적으로 Obsidian을 따르며 일반 설정에서 바꿀 수 있습니다. 화살표 키나 Home/End 키로 탭을 전환할 수 있습니다.

인터페이스 언어는 Assistant 자체의 문구와 레이아웃만 바꿉니다. 변환 언어, 템플릿 및 OCR은 작업 옵션과 DocWen 설정에서 관리합니다.

DocWen을 업데이트한 뒤 원하는 형식이 보이지 않으면 명령 팔레트에서 ‘DocWen 연결 확인’ 명령을 실행하세요. 사이드바의 ‘작업’ 영역에서 ‘사용 가능한 내보내기 형식 새로 고침’을 누르면 현재 파일에 사용할 수 있는 형식을 다시 불러옵니다.

## 제한 사항

- Markdown을 Word로 내보낼 때는 PNG, JPEG, GIF, BMP, WebP 이미지를 사용할 수 있습니다. SVG 또는 ICO 이미지를 삽입하면 내보내기가 중단됩니다. 이미지의 총 크기는 6 MB(6,000,000바이트)까지이며 같은 이미지는 여러 번 사용해도 한 번만 계산합니다.
- 처리 중 파일이 바뀌었다면 현재 파일을 확인한 뒤 다시 시작하세요. 저장 결과를 확인할 수 없다는 알림이 나오면 다시 시도하기 전에 선택한 출력 폴더에 파일이 이미 있는지 확인하세요.

Word로 내보낸 뒤 다시 변환해도 원본 Markdown이 그대로 복원되지는 않습니다. 지원되는 표시 내용은 변환되지만 미지원 문법, 포함된 노트의 펼침, 일부 서식은 유지되지 않을 수 있습니다. 원본 노트를 보관하고 다시 변환한 문서를 확인하세요.

## 개인정보 보호 및 보안

문서는 컴퓨터 안에서 처리됩니다. 내보내기, 교정, 제목 번호 매기기를 할 때 플러그인은 선택한 파일의 임시 복사본을 로컬 DocWen에 전달합니다. 해당 노트가 하나의 편집기에만 열려 있으면 복사본에 저장하지 않은 내용도 포함됩니다. 노트가 명시적으로 참조하는 이미지만 함께 처리하며, Vault 전체에서 무관한 파일을 찾거나 문서를 업로드하지 않습니다.

사용할 수 있는 내보내기 형식을 확인할 때는 저장된 파일의 임시 복사본을 검사합니다. **DocWen에서 열기**를 선택하면 플러그인이 원본 파일의 로컬 경로를 DocWen 데스크톱 앱에 전달합니다.

내보내기는 선택한 폴더에 저장하고, 교정은 노트를 수정하지 않습니다. 제목 번호는 원본 노트의 위치와 본문이 바뀌지 않았을 때만 반영합니다. 처리 중 이름을 바꾸거나 파일을 교체했다면 현재 노트에서 다시 실행하세요. Store 설치 경로는 플러그인 설정에 저장하지 않습니다. 개발자용 세부 사항은 [연동 명세](../cli-integration.md)를 참고하세요.

## 다른 플러그인과 함께 사용하기

<details>
<summary>어떤 플러그인 작업이 노트를 수정하나요?</summary>

| 프로젝트와 사용 안내 | 표시, 원본 편집, 출력 |
| --- | --- |
| [DocWen (Core)](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.ko-KR.md) | 변환된 파일을 만듭니다. 입력 확장은 원본 구문을 해석하고, 내보내기 설정은 출력과 번호를 결정합니다. |
| [DocWen Assistant](../product-requirements.md) | 내보내기는 별도의 출력을 저장하고, 교정은 읽기만 합니다. 제목 번호 작업을 명시적으로 실행하면 원본 Markdown을 편집합니다. |
| [Chrono Notes](https://github.com/ZHYX91/obsidian-chrono-notes/blob/main/docs/i18n/README.ko-KR.md) | 달력과 작업 화면은 색인을 읽습니다. 완료 상태나 날짜를 바꾸면 원본 Markdown을 수정하고, 만들기 작업은 새 노트를 생성합니다. |
| [Property Order](https://github.com/ZHYX91/obsidian-property-order/blob/main/docs/i18n/README.ko-KR.md) | 후보 설정은 메뉴를 바꿉니다. 값을 정렬하거나 옮기면 해당 YAML 목록을 편집하며, 텍스트가 아닌 값이 문자열로 바뀔 수 있습니다. |
| [Link Integrity](https://github.com/ZHYX91/obsidian-link-integrity/blob/main/docs/i18n/README.ko.md) | 규칙은 분석 결과를 필터링하거나 분석에 포함할 그래프 연결을 바꿉니다. 노트의 링크는 다시 쓰지 않습니다. |
| [Folder Nodes](https://github.com/ZHYX91/obsidian-folder-nodes/blob/main/docs/i18n/README.ko.md) | 화면은 노드 구조를 보여 줍니다. 만들기, 이동, 이름 변경, 병합, 삭제는 노트, 폴더 또는 구조 속성을 변경합니다. |
| [Number Suite](https://github.com/ZHYX91/obsidian-number-suite/blob/main/docs/i18n/README.ko.md) | 가상 번호는 표시에 반영됩니다. 노트별 설정은 속성에 저장되며, 번호 쓰기·제거·다시 매기기는 제목 텍스트를 변경합니다. |
| [Structural Tables](https://github.com/ZHYX91/obsidian-structural-tables/blob/main/docs/i18n/README.ko.md) | 표 보기와 모양 예시는 노트를 편집하지 않습니다. 표 편집은 Markdown을 수정하고, Base 변환은 레코드 파일을 만듭니다. |

</details>

## 개발

Node.js 24.19.0과 npm 11.17.0을 사용합니다. `npm ci`, `npm run check`, `npm run release`를 실행합니다. 소스는 `src/`, 테스트는 `tests/`에 있으며 생성된 `dist/`와 `release/` 파일은 소스가 아닙니다.

안정 문서: [제품 요구사항](../product-requirements.md) · [UX 사양](../ux-spec.md) · [아키텍처](../architecture.md) · [테스트 전략](../testing-strategy.md)

저장소 거버넌스: [변경 기록](../../CHANGELOG.md) · [기여 안내](../../CONTRIBUTING.md) · [보안](../../SECURITY.md)

## 지원

Obsidian에서는 **일반 → 도움말**에서 **사용 안내** 또는 **문제 신고**를 열 수 있습니다.

- 질문, 버그 신고 및 제안은 [GitHub Issues](https://github.com/ZHYX91/obsidian-docwen-assistant/issues/new/choose)에 등록하세요.
- Obsidian 외부의 변환, OCR, 교정 또는 CLI 동작은 [DocWen Core Issues](https://github.com/ZHYX91/docwen/issues)에 제출하세요.
- 취약점이나 민감한 보안 문제는 [GitHub 비공개 취약점 신고 양식](https://github.com/ZHYX91/obsidian-docwen-assistant/security/advisories/new)으로만 신고하세요.
- 저장소 소유자와 초대받은 협업자만 풀 리퀘스트를 제출할 수 있습니다.

공개 게시 전 비공개 문서 내용, 파일 및 Vault 경로, CLI 로그, 실행 파일 위치와 자격 증명을 제거하세요.

## 라이선스

MIT © ZhengYX
