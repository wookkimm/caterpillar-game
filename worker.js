// 애벌레 아레나 - Cloudflare용. 화면 파일은 public 폴더에서 바로 나가고, 게임은 Arena 하나가 맡는다.
import createGame from './engine.js';
import { DurableObject } from 'cloudflare:workers';

export class Arena extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.game = createGame({ adminKey: env.ADMIN_KEY, gameSec: env.GAME_SEC });
  }
  async fetch(req) {
    if (new URL(req.url).pathname === '/skins') return Response.json(this.game.skins(), { headers: { 'Cache-Control': 'no-store' } });
    const [client, ws] = Object.values(new WebSocketPair());
    ws.accept();
    this.game.connect(ws, false);
    ws.addEventListener('message', e => this.game.message(ws, e.data));
    ws.addEventListener('close', () => this.game.disconnect(ws));
    ws.addEventListener('error', () => this.game.disconnect(ws));
    return new Response(null, { status: 101, webSocket: client });
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), live = url.pathname === '/ws';
    if (live) {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('실시간 연결 전용 주소예요', { status: 426 });
      // 다른 사이트에서 몰래 붙는 것을 막는다
      const from = req.headers.get('Origin');
      if (from && from !== url.origin) return new Response('허용되지 않은 접속이에요', { status: 403 });
    } else if (url.pathname !== '/skins') return new Response('없는 주소예요', { status: 404 });
    // 모두 같은 게임판으로 모은다 (한국에서 가까운 아시아 지역에 만든다)
    return env.ARENA.get(env.ARENA.idFromName('main'), { locationHint: 'apac' }).fetch(req);
  },
};
