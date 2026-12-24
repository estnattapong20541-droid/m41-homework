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
  let user = null, stops = [];
  const stop = () => { stops.forEach(f => f()); stops = []; };
  const fail = e => on.error(e);
  const taskDoc = id => fs.doc(db, 'tasks', id);
  // รูปแยกเก็บทีละเอกสารใต้งาน จะโหลดเมื่อเปิดดูงานนั้นเท่านั้น
  const photoDoc = (id, pid) => fs.doc(db, 'tasks', id, 'photos', pid);

  async function enter() {
    stop();
    const me = fs.doc(db, 'progress', user.uid);
    if (!(await fs.getDoc(me)).exists()) await fs.setDoc(me, { done: {} });
    stops.push(
      fs.onSnapshot(fs.collection(db, 'tasks'), { includeMetadataChanges: true }, s => {
        on.live(!s.metadata.fromCache);
        on.tasks(s.docs.map(d => ({ ...d.data(), id: d.id })));
      }, fail),
      fs.onSnapshot(fs.collection(db, 'progress'), s => {
        const count = {};
        let mine = {};
        s.forEach(d => {
          const done = d.data().done || {};
          if (d.id === user.uid) mine = done;
          for (const id in done) count[id] = (count[id] || 0) + 1;
        });
        on.progress({ mine, count, total: s.size });
      }, fail));
    // อีเมลแอดมินอยู่ในกฎฝั่งเซิร์ฟเวอร์เท่านั้น จึงถามสิทธิ์ด้วยการลองอ่าน
    const admin = await fs.getDoc(fs.doc(db, 'admin', 'check')).then(() => true, () => false);
    on.state('ready', { uid: user.uid, admin, name: user.displayName || 'เพื่อนในห้อง' });
  }

  au.onAuthStateChanged(auth, async u => {
    user = u;
    stop();
    if (!u) return on.state('signin');
    if (u.isAnonymous) return au.signOut(auth);
    try {
      const m = await fs.getDoc(fs.doc(db, 'members', u.uid));
      if (m.exists()) await enter(); else on.state('join');
    } catch (e) { fail(e); }
  });

  return {
    signIn: () => au.signInWithPopup(auth, new au.GoogleAuthProvider()),
    signOut: () => au.signOut(auth),
    async join(code) {
      await fs.setDoc(fs.doc(db, 'members', user.uid), { code });
      await enter();
    },
    newId: () => fs.doc(fs.collection(db, 'tasks')).id,
    // บันทึกงานกับรูปพร้อมกัน ถ้าส่วนใดไม่ผ่านจะไม่บันทึกเลย
    save({ id, ...t }, add = [], drop = []) {
      const b = fs.writeBatch(db);
      b.set(taskDoc(id), t);
      add.forEach(p => b.set(photoDoc(id, p.id), { data: fs.Bytes.fromUint8Array(p.bytes) }));
      drop.forEach(pid => b.delete(photoDoc(id, pid)));
      return b.commit();
    },
    remove({ id, photos = [] }) {
      const b = fs.writeBatch(db);
      photos.forEach(pid => b.delete(photoDoc(id, pid)));
      b.delete(taskDoc(id));
      return b.commit();
    },
    async photo(id, pid) {
      const d = await fs.getDoc(photoDoc(id, pid));
      return d.exists() ? d.data().data.toUint8Array() : null;
    },
    setDone: (id, yes) => fs.updateDoc(fs.doc(db, 'progress', user.uid),
      { [`done.${id}`]: yes ? true : fs.deleteField() }),
  };
}
