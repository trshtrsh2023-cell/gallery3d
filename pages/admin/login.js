import { useState, useEffect } from 'react';
import { useRouter } from 'next/router';
import Head from 'next/head';
import PrismBackdrop from '../../components/PrismBackdrop';

export default function AdminLogin() {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [needSetup, setNeedSetup] = useState(false);
  useEffect(() => { fetch('/api/admin/setup', { cache: 'no-store' }).then((r) => r.json()).then((d) => setNeedSetup(!!d.needed)).catch(() => {}); }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError('الرجاء إدخال اسم المستخدم وكلمة المرور');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password })
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'تعذّر تسجيل الدخول');
        setLoading(false);
        return;
      }
      router.push('/admin/dashboard');
    } catch (e) {
      setError('تعذّر الاتصال بالخادم');
      setLoading(false);
    }
  }

  return (
    <div className="lg-page" dir="rtl">
      <Head>
        <title>دخول الإدارة — معرض الفوتوغرافيا الافتراضي</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <style>{CSS}</style>
      <PrismBackdrop active={true} />
      <form onSubmit={handleSubmit} className="lg-box">
        <div className="lg-mark gx-rise gx-d1">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#09090b" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="12" cy="12" r="10" /><line x1="14.31" y1="8" x2="20.05" y2="17.94" /><line x1="9.69" y1="8" x2="21.17" y2="8" />
            <line x1="7.38" y1="12" x2="13.12" y2="2.06" /><line x1="9.69" y1="16" x2="3.95" y2="6.06" /><line x1="14.31" y1="16" x2="2.83" y2="16" />
          </svg>
        </div>
        <h1 className="gx-title gx-rise gx-d2" style={{ fontSize: '30px', margin: '14px 0 4px' }}>دخول الإدارة</h1>
        <p className="lg-sub gx-rise gx-d2">معرض الفوتوغرافيا الافتراضي — جمعية الثقافة والفنون بالطائف</p>

        <div className="gx-rise gx-d3 lg-fields">
          <input className="lg-input" placeholder="اسم المستخدم" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" />
          <input className="lg-input" placeholder="كلمة المرور" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </div>

        {error && <div className="lg-err" role="alert">{error}</div>}

        <button type="submit" className="lg-btn gx-rise gx-d4" disabled={loading}>
          {loading ? 'جاري الدخول…' : 'دخول'}
        </button>

        <a href="/" className="lg-link gx-rise gx-d5">↩ العودة للمعرض</a>
        {needSetup && <a href="/admin/setup" className="lg-link gx-rise gx-d5">لا يوجد حساب إداري بعد — إعداد الحساب الأول</a>}
      </form>
    </div>
  );
}

const CSS = `
  .lg-page {
    position: relative;
    min-height: 100vh;
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    overflow: hidden;
    background: #09090b;
    color: #f4f4f5;
  }
  .lg-box {
    position: relative;
    z-index: 2;
    width: min(92vw, 420px);
    padding: 36px 30px 28px;
    text-align: center;
    background: rgba(15, 16, 21, 0.68);
    backdrop-filter: blur(42px) saturate(145%);
    -webkit-backdrop-filter: blur(42px) saturate(145%);
    border: 1px solid rgba(255, 255, 255, 0.11);
    border-radius: 26px;
    box-shadow: 0 28px 80px rgba(0, 0, 0, 0.78);
  }
  .lg-mark {
    width: 56px;
    height: 56px;
    margin: 0 auto;
    border-radius: 16px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: linear-gradient(135deg, #f59e0b, #d97706);
    box-shadow: 0 14px 30px -8px rgba(245,158,11,.45);
  }
  .lg-sub { color: #a1a1aa; font-size: 13px; line-height: 1.8; margin: 0 0 24px; }
  .lg-fields { display: flex; flex-direction: column; gap: 12px; margin-bottom: 14px; }
  .lg-input {
    width: 100%;
    box-sizing: border-box;
    padding: 12px 14px;
    border-radius: 14px;
    border: 1px solid rgba(255, 255, 255, 0.10);
    background: rgba(255, 255, 255, 0.045);
    color: #f4f4f5;
    font-size: 15px;
    font-family: inherit;
    text-align: right;
    outline: none;
    transition: border-color .2s ease, background .2s ease, box-shadow .2s ease;
  }
  .lg-input:focus {
    border-color: rgba(245, 158, 11, 0.65);
    background: rgba(255, 255, 255, 0.075);
    box-shadow: 0 0 0 4px rgba(245, 158, 11, 0.12);
  }
  .lg-input::placeholder { color: #71717a; }
  .lg-btn {
    width: 100%;
    padding: 13px 16px;
    border: none;
    border-radius: 14px;
    background: linear-gradient(135deg, #f59e0b, #d97706);
    color: #09090b;
    font-size: 15.5px;
    font-weight: 700;
    font-family: inherit;
    cursor: pointer;
    box-shadow: 0 14px 30px -8px rgba(245, 158, 11, 0.45);
    transition: transform .18s ease, filter .18s ease;
  }
  .lg-btn:hover:not(:disabled) { filter: brightness(1.06); transform: translateY(-1px); }
  .lg-btn:disabled { opacity: 0.65; cursor: not-allowed; }
  .lg-err { color: #fca5a5; background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.26); border-radius: 12px; padding: 9px 12px; font-size: 13px; margin-bottom: 14px; }
  .lg-link { display: block; margin-top: 16px; color: #a1a1aa; font-size: 12.5px; text-decoration: none; transition: color .2s; }
  .lg-link:hover { color: #fbbf24; }
`;