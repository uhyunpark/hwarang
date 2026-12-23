# 화랑 HWARANG

660년 황산벌, 열여섯 살 화랑이 계백에게 맞서는 웹 쿼터뷰 액션 게임입니다. 세키로의 튕겨내기와 고스트 오브 쓰시마의 바람과 대치에서 영감을 받았습니다.
느낌을 확인하기 위한 5분 안팎의 첫 플레이어블이며, 코드와 3D 모델, 소리를 모두 AI가 만들었습니다.

![타이틀 화면](docs/title.jpg)
![계백과의 결투](docs/gyebaek.jpg)

## 실행

Node.js가 필요합니다. 데스크톱 Chrome에서 확인했습니다.

```
npm install
npm run dev
```

| 조작 | 키보드 | 마우스 |
|---|---|---|
| 이동 | WASD, 방향키 | |
| 베기, 결정타 | J | 왼쪽 버튼 |
| 막기, 튕겨내기 | K | 오른쪽 버튼 |
| 회피 | Space | |
| 회복 | R | |
| 일시정지 | Esc | |

주소 뒤에 `?at=1`(첫 결투), `?at=2`(대치), `?at=3`(계백전)을 붙이면 해당 구간부터 시작합니다. `?bot=0.9`를 붙이면 봇이 플레이합니다.

## 만든 방법

| 역할 | 사용한 것 |
|---|---|
| 설계, 전투, 캐릭터, 배경, 모션, 이펙트, 소리, UI | Claude Opus 5.6 (Claude Code, 서브에이전트 병렬 작업) |
| 전투 로직 검증 | Claude Fable 5.2 |
| 이펙트와 소리 초반 작업 | Codex CLI (GPT-6.1 Terra) |
| 3D 모델 | Blender 5.2 LTS, Python 스크립트로 생성 (`tools/blender/`) |
| 소리와 음악 | Web Audio 실시간 합성, 음원 파일 없음 |
| 런타임 | Three.js 0.188, TypeScript 7, Vite 8 |

**프롬프트 하나가 커밋 하나입니다.** 각 커밋 본문에 그 커밋을 만든 프롬프트 원문이 있습니다.

```
git log --reverse
```

## 테스트 루프

봇이 사람과 같은 입력으로 게임을 플레이하고, 에이전트가 그 결과를 보고 고칩니다. 자세한 방법은 [CLAUDE.md](CLAUDE.md)에 있습니다.

| 명령 | 하는 일 |
|---|---|
| `npm test` | 끝까지 깨지는지, 멈추는 곳은 없는지 확인 |
| `npm run balance` | 실력이 다른 봇 4종의 클리어율과 사망 횟수 |
| `npm run shots -- 3 5,10` | 실제 화면 캡처와 콘솔 오류 확인 (Chrome 필요) |
| `npm run perf` | 실제 프레임 시간 측정 (Chrome 필요) |

## 역사와 창작

계백이 사로잡은 관창을 살려 보냈고 관창이 다시 돌격했다는 『삼국사기』의 기록이 부활 시스템의 바탕입니다.
계백과의 일대일 결투, 음력 7월의 억새밭, 화랑의 깃털 관모는 창작입니다.

참고: [황산벌 전투](https://encykorea.aks.ac.kr/Article/E0065183), [조우관](https://encykorea.aks.ac.kr/Article/E0052429), [본국검](https://encykorea.aks.ac.kr/Article/E0023743), [환두대도](https://en.wikipedia.com/wiki/Hwandudaedo)

## 글꼴

동해독도, 고운바탕, Yuji Boku를 SIL Open Font License로 사용합니다. 라이선스 전문은 `src/ui/fonts/`에 있습니다.
