import { useState } from 'react';
import Head from 'next/head';

export default function AdminSetup() {
  const [secret, setSecret] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [ok, setOk] = useState(false);
  const [loading, setLoading] = useState(false);
  const [diag, setDiag] = useState(null);

  async function handleSubmit(e) {
    e.preventDefault();
    setMsg(''); setOk(false); setLoading(true);
    try {
      const res = await fetch('/api/admin/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret, username: username.trim(), password })
      });
      const data = await res.json();
      if (!res.ok) { setMsg(data.error || 'فشل الإنشاء'); setLoading(false); return; }
      setOk(true);
      setMsg(`تم إنشاء حساب الأدمن "${data.username}" بنجاح — يمكنك الآن تسجيل الدخول من /admin/login`);
    } catch (e) {
      setMsg('تعذّر الاتصال بالخادم');
    }
    setLoading(false);
  }

  async function runDiag() {
    setDiag('...جاري الفحص');
    try {
      const res = await fetch('/api/diag');
      const data = await res.json();
      setDiag(data);
    } catch (e) {
      setDiag({ error: 'تعذّر الوصول لنقطة التشخيص' });
    }
  }

  return (
    <div className="lg-page" dir="rtl"><style>{CSS}</style><div className="gx-bg"><div className="gx-grid" /></div>
      <Head>
        <title>إعداد أول حساب أدمن</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <div className="gx-glass lg-box gx-rise" style={{ width: "min(92vw, 520px)", textAlign: "right" }}>
        <h1 className="gx-title" style={{ fontSize: "24px", marginBottom: "10px" }}>إنشاء / تحديث حساب أدمن</h1>
        <p style={styles.sub}>
          هذه الصفحة محمية بسر الإعداد <code>ADMIN_SETUP_SECRET</code> الذي تضعه في متغيرات البيئة.
          استخدمها لإنشاء أول حساب أدمن دون الحاجة لتوليد bcrypt يدوياً.
        </p>

        <form onSubmit={handleSubmit}>
          <input className="gx-input" style={{ marginBottom: "10px" }} type="password" placeholder="ADMIN_SETUP_SECRET" value={secret} onChange={(e) => setSecret(e.target.value)} />
          <input className="gx-input" style={{ marginBottom: "10px" }} placeholder="اسم المستخدم (مثال: admin)" value={username} onChange={(e) => setUsername(e.target.value)} />
          <input className="gx-input" style={{ marginBottom: "10px" }} type="password" placeholder="كلمة المرور (٦ أحرف على الأقل)" value={password} onChange={(e) => setPassword(e.target.value)} />
          <button type="submit" disabled={loading} className="gx-btn primary">{loading ? '...جاري الإنشاء' : 'إنشاء / تحديث الحساب'}</button>
        </form>

        {msg && <div style={ok ? styles.okMsg : styles.errMsg}>{msg}</div>}

        <hr style={styles.hr} />

        <button onClick={runDiag} className="gx-btn ghost">فحص الربط مع Supabase (تشخيص)</button>
        {diag && (
          <pre style={styles.pre}>{typeof diag === 'string' ? diag : JSON.stringify(diag, null, 2)}</pre>
        )}

        <a href="/admin/login" style={styles.back}>↩ الذهاب لتسجيل الدخول</a>
      </div>
    </div>
  );
}

const CSS = `
  .lg-page { position: relative; min-height: 100vh; width: 100%; display: flex; align-items: center; justify-content: center; padding: 24px; overflow: hidden; }
  .lg-box { position: relative; z-index: 2; padding: 30px; }
`;
const styles = {
  sub: { color: '#a1a1aa', fontSize: '12.5px', lineHeight: 1.8, marginBottom: '20px' },
  okMsg: { marginTop: '14px', color: '#34d399', fontSize: '13px', lineHeight: 1.7 },
  errMsg: { marginTop: '14px', color: '#f87171', fontSize: '13px', lineHeight: 1.7 },
  hr: { border: 'none', borderTop: '1px solid #27272a', margin: '22px 0' },
  pre: { marginTop: '12px', background: '#000', color: '#9fcf9f', padding: '12px', borderRadius: '10px', fontSize: '11.5px', direction: 'ltr', textAlign: 'left', overflowX: 'auto', maxHeight: '320px' },
  back: { display: 'block', marginTop: '18px', color: '#71717a', fontSize: '12.5px', textAlign: 'center', textDecoration: 'none' }
};
