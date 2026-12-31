// 서버와 화면이 함께 쓰는 규칙 (숫자를 바꾸면 게임 느낌이 바뀝니다)
(function (root) {
  const RULES = {
    TICK_MS: 40,          // 1초에 25번 계산
    GAME_SEC: 300,        // 한 판 시간(초). 300 = 5분
    WORLD_R: 1700,        // 운동장 반지름
    FOOD: 480,            // 먹이 개수
    SPEED: 155,           // 평소 속도
    BOOST: 290,           // 빠르게 달릴 때 속도
    BOOST_COST_SEC: 0.3,  // 빠르게 달리면 0.3초마다 크기가 1 줄어든다
    SAFE_SEC: 3,          // 태어난 뒤 보호 시간(초)
    MAX_PLAYERS: 40,
    NAME_MAX: 10,
    radius: s => 12 + Math.min(20, Math.sqrt(s) * 0.95),
    length: s => 110 + s * 5.5,
    turn: s => 3.9 - Math.min(1.3, Math.sqrt(s) * 0.06),
  };
  if (typeof module !== 'undefined') module.exports = RULES; else root.RULES = RULES;
})(this);
