// ที่เก็บข้อมูลจริงของห้อง: Firebase Authentication + Cloud Firestore
const V = '12.19.0';
const base = `https://www.gstatic.com/firebasejs/${V}`;

export async function createStore(config, on) {
  const [app, au, fs] = await Promise.all(
    ['app', 'auth', 'firestore'].map(n => import(`${base}/firebase-${n}.js`)));
  const fb = app.initializeApp(config);
  const auth = au.getAuth(fb);
  const db = fs.getFirestore(fb);
  if (window.FIREBASE_EMULATOR) {
    au.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    fs.connectFirestoreEmulator(db, '127.0.0.1', 8080);
    window.__fb = { auth, au };
  }
  // รหัสห้องมากับลิงก์ (?k=...) เพื่อนจึงไม่ต้องพิมพ์เอง
  let code = new URLSearchParams(location.search).get('k');
  let user = null, stops = [], mine = {}, carry = null;
  const stop = () => { stops.forEach(f => f()); stops = []; };
  const fail = e => on.error(e);
  const my = () => fs.doc(db, 'progress', user.uid);

  async function enter() {
    stop();
    // ย้ายงานที่ติ๊กไว้ก่อนเข้าบัญชี Google ตามมาด้วย
    if (carry && Object.keys(carry).length) await fs.setDoc(my(), { done: carry }, { merge: true });
    carry = null;
    // อีเมลแอดมินอยู่ในกฎฝั่งเซิร์ฟเวอร์เท่านั้น จึงถามสิทธิ์ด้วยการลองอ่าน
    const admin = !user.isAnonymous && await fs.getDoc(fs.doc(db, 'admin', 'check')).then(() => true, () => false);
    stops.push(
      fs.onSnapshot(fs.collection(db, 'tasks'), { includeMetadataChanges: true }, s => {
        on.live(!s.metadata.fromCache);
        on.tasks(s.docs.map(d => ({ ...d.data(), id: d.id })));
      }, fail),
      fs.onSnapshot(fs.collection(db, 'progress'), s => {
        const count = {};
        mine = {};
        s.forEach(d => {
          const done = d.data().done || {};
          if (d.id === user.uid) mine = done;
          for (const id in done) count[id] = (count[id] || 0) + 1;
        });
        on.progress({ mine, count });
      }, fail));
    const name = user.displayName || user.providerData[0]?.displayName || 'เพื่อนในห้อง';
    on.state('ready', { uid: user.uid, admin, name, anon: user.isAnonymous });
  }

  async function attempt() {
    const me = fs.doc(db, 'members', user.uid);
    if (!(await fs.getDoc(me)).exists()) {
      if (!code) return on.state('join');
      try { await fs.setDoc(me, { code }); }
      catch (e) {
        if (e.code !== 'permission-denied') throw e;
        code = null;
        return on.state('join', null, 'รหัสห้องไม่ถูกต้อง');
      }
    }
    await enter();
  }

  // เข้าแบบไม่ใช้บัญชี ถ้ายังไม่ได้เปิดใน Firebase ให้กลับไปใช้ Google
  const anonymous = () => au.signInAnonymously(auth).catch(e => {
    if (!/operation-not-allowed|admin-restricted/.test(e.code)) return fail(e);
    on.state('signin');
  });

  au.onAuthStateChanged(auth, async u => {
    user = u;
    stop();
    if (!u) return code ? anonymous() : on.state('join');
    try { await attempt(); } catch (e) { fail(e); }
  });

  return {
    async google() {
      const provider = new au.GoogleAuthProvider();
      if (!user?.isAnonymous) return au.signInWithPopup(auth, provider);
      try {
        await au.linkWithPopup(user, provider);
        await user.getIdToken(true);
        await attempt();
      } catch (e) {
        // บัญชีนี้เคยใช้จากเครื่องอื่นแล้ว จึงสลับไปบัญชีเดิมแทน
        if (e.code !== 'auth/credential-already-in-use') throw e;
        const known = au.GoogleAuthProvider.credentialFromError(e);
        carry = mine;
        try { await (known ? au.signInWithCredential(auth, known) : au.signInWithPopup(auth, provider)); }
        catch (err) { carry = null; throw err; }
      }
    },
    signOut: () => au.signOut(auth),
    async join(c) {
      code = c;
      await (user ? attempt() : anonymous());
    },
    newId: () => fs.doc(fs.collection(db, 'tasks')).id,
    save: ({ id, ...t }) => fs.setDoc(fs.doc(db, 'tasks', id), t),
    remove: id => fs.deleteDoc(fs.doc(db, 'tasks', id)),
    setDone: (id, yes) => fs.setDoc(my(), { done: { [id]: yes ? true : fs.deleteField() } }, { merge: true }),
  };
}
