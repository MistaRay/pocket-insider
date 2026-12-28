// Sign-in for the /admin page. The password is only ever read from the ADMIN_KEY setting.
import crypto from 'node:crypto';

const HOURS = 12, TRIES = 10;
const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());

export class Admin {
  /** secure = only send the sign-in cookie over https. Off on localhost. */
  constructor(password, posts, { secure = false } = {}) {
    this.password = password;
    this.posts = posts;
    this.flags = `; Path=/api/admin; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
  }
  #sign(expires) { return crypto.createHmac('sha256', this.password).update(`admin session ${expires}`).digest('base64url'); }

  /** Returns a cookie and when it runs out, or null for a wrong password. Throws once a visitor has tried too often. */
  async signIn(password, visitor, TooMany) {
    if (await this.posts.hit('sign-in ' + visitor) > TRIES) throw new TooMany('Too many attempts. Try again in an hour.');
    if (typeof password !== 'string' || !same(password, this.password)) return null;
    const expires = Date.now() + HOURS * 36e5;
    return { until: expires, cookie: `admin=${expires}.${this.#sign(expires)}; Max-Age=${HOURS * 3600}${this.flags}` };
  }
  signOut() { return `admin=; Max-Age=0${this.flags}`; }

  /** Sessions are signed with the password, so changing it signs everyone out. */
  check(req) {
    const [, expires, mark] = /(?:^|;\s*)admin=(\d+)\.([\w-]+)/.exec(req.headers.cookie || '') || [];
    return !!mark && +expires > Date.now() && same(mark, this.#sign(expires));
  }
}
