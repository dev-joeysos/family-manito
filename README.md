# 🎄 몰래 마니또

가족끼리 연말 마니또를 하려고 만든 가벼운 이벤트성 웹앱이에요.
각자 폰으로 링크에 들어와 참여하고, 짝이 정해지면 편지와 선물을 준비한 뒤 공개일에 다 같이 확인해요.

- 기간: 2026년 12월 (공개일 12월 19일, 12월 20일 종료)
- 용도: 우리 가족과 여자친구네 가족이 각각 따로 진행할 수 있게, 초대 코드마다 방을 나눴어요
- 상태: **종료**. 지금 배포 주소에는 `closed/`의 종료 안내 화면만 떠요.

## 화면

| 시작 | 첫 화면 | 초대 | 내 마니또 |
| :---: | :---: | :---: | :---: |
| <img src="docs/01-intro.jpg" width="200"> | <img src="docs/02-home.jpg" width="200"> | <img src="docs/03-invite.jpg" width="200"> | <img src="docs/06-my-manito.jpg" width="200"> |
| **편지 쓰기** | **오늘의 비밀 미션** | **도장판** | **공개일** |
| <img src="docs/07-letter.jpg" width="200"> | <img src="docs/09-mission.jpg" width="200"> | <img src="docs/10-stamp.jpg" width="200"> | <img src="docs/11-reveal.jpg" width="200"> |

> 화면 속 이름과 편지는 시험용으로 넣은 예시예요.

## 무엇을 했나

| 단계 | 내용 |
| --- | --- |
| 만들기 | 누구나 새 마니또를 만들고 인원(2~8명), 예산(2만원 이내), 공개일을 정해요. 설정은 만든 사람만 바꿀 수 있어요. |
| 참여 | 초대 링크로 들어와 실명으로 참여해요. 진행자 없이, 인원이 다 차면 자동으로 짝을 뽑고 짝은 바꿀 수 없어요. |
| 준비 | 토스처럼 한 화면에 하나씩: 내 마니또 확인, 편지 쓰기, 선물 준비. |
| 비밀 미션 | 매일 나오는 미션을 해내면 도장판에 도장이 찍혀요. 공개일에 편지와 함께 해낸 미션도 공개돼요. |
| 공개 | 공개일에 누가 누구의 마니또였는지, 편지와 미션을 한 번에 보여 줘요. |

그 밖에 눈과 색종이 애니메이션, WebAudio로 직접 연주하는 연말 캐럴(징글벨, Deck the Halls, 올드 랭 사인), 카톡 공유용 og:image를 넣었어요.

## 구조

```
index.html        화면 전체 (인라인 CSS/JS, 빌드 없음)
api/index.js      Vercel 함수 하나 (Node, ESM)
og.jpg            카톡 공유 미리보기 이미지
vercel.json       보안 헤더
closed/           종료 후 배포한 안내 화면과 410을 돌려주는 API
docs/             README용 화면 캡처
```

- **저장**: Upstash Redis(REST, 무료 요금제). 방마다 해시 하나(`manito:<code>`)에 설정, 참여자, 짝, 편지, 미션 기록을 저장하고 90일 뒤 자동으로 지워요. 값은 AES-256-GCM으로 암호화해요.
- **로그인**: 아이디와 비밀번호(scrypt 해시) + HMAC 서명 HttpOnly 쿠키. 시도 횟수 제한을 둬요. 카카오, 네이버, 구글 OAuth도 코드는 있지만 키를 넣지 않아 실제로는 쓰지 않았어요.
- **동기화**: 5초 폴링.

## 직접 돌려 보려면

1. Vercel에 이 폴더를 그대로 배포해요.
2. Upstash Redis를 연결해 `KV_REST_API_URL`, `KV_REST_API_TOKEN` 환경 변수를 넣어요.
3. (선택) 소셜 로그인: `KAKAO_REST_KEY`, `KAKAO_CLIENT_SECRET`, `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. 리디렉트 주소는 `https://<배포 주소>/api`.

## 돌아보며

- 처음엔 localStorage로 사람을 구분했는데, 폰을 바꾸거나 브라우저를 지우면 자리를 잃어서 마지막에 아이디 로그인으로 바꿨어요.
- 하단 탭 메뉴를 없애고 토스처럼 한 화면에 하나씩 순서대로 안내하는 방식으로 바꿨어요.
- 무료 요금제(Vercel Hobby, Upstash Free)만으로 충분했어요.
