# 애벌레 아레나

우리 반이 함께 하는 애벌레 게임. 학생은 게임 주소로, 선생님은 주소 뒤에 `/teacher`를 붙여 들어갑니다.

[![Render에 올리기](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/wookkimm/caterpillar-game)

- 선생님 화면 비밀번호는 Render의 환경 변수 `ADMIN_KEY`에 정합니다.
- 속도, 먹이 개수, 운동장 크기는 `public/shared.js`에서 바꿉니다.
- 게임 규칙은 `engine.js` 하나이고, `server.js`는 Render용, `worker.js`는 Cloudflare용입니다.
