import { useEffect, useRef, useState } from 'react';

const GOOGLE_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || '';

// شاشة الدخول: زائر (اسم فقط) — عضو/إداري (دخول) — حساب جديد (مع مزايا التسجيل)
export default function EntryAuth({ visitorName, setVisitorName, onGuestEnter, entering, onAuthed }) {
  const [tab, setTab] = useState('guest');
  const [f, setF] = useState({ identifier: '', password: '', username: '', email: '', fullName: '', password2: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const gRef = useRef(null);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function post(url, body) {
    setBusy(true); setErr('');
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) { setErr(d.error || 'تعذّر تنفيذ العملية'); setBusy(false); return; }
      setBusy(false);
      onAuthed(d.user);
    } catch (e) { setErr('تعذّر الاتصال بالخادم'); setBusy(false); }
  }

  const doLogin = () => {
    if (!f.identifier.trim() || !f.password) { setErr('أدخل اسم المستخدم أو البريد وكلمة المرور'); return; }
    post('/api/auth/login', { identifier: f.identifier, password: f.password });
  };
  const doRegister = () => {
    if (f.password !== f.password2) { setErr('كلمتا المرور غير متطابقتين'); return; }
    post('/api/auth/register', { username: f.username, email: f.email, password: f.password, fullName: f.fullName });
  };

  // زر Google (يظهر فقط إذا ضُبط NEXT_PUBLIC_GOOGLE_CLIENT_ID)
  useEffect(() => {
    if (!GOOGLE_ID || tab === 'guest') return undefined;
    let dead = false;
    const init = () => {
      if (dead || !window.google || !window.google.accounts || !gRef.current) return;
      window.google.accounts.id.initialize({ client_id: GOOGLE_ID, callback: (resp) => post('/api/auth/google', { credential: resp.credential }) });
      gRef.current.innerHTML = '';
      window.google.accounts.id.renderButton(gRef.current, { theme: 'filled_black', size: 'large', text: tab === 'register' ? 'signup_with' : 'signin_with', shape: 'pill', width: 300, locale: 'ar' });
    };
    if (window.google && window.google.accounts) init();
    else if (!document.getElementById('gsi-client')) {
      const s = document.createElement('script');
      s.id = 'gsi-client'; s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.defer = true;
      s.onload = init; document.head.appendChild(s);
    } else { const t = setInterval(() => { if (window.google && window.google.accounts) { clearInterval(t); init(); } }, 300); return () => { dead = true; clearInterval(t); }; }
    return () => { dead = true; };
    // eslint-disable-next-line
  }, [tab]);

  const field = (label, k, props = {}) => (
    <label className="ea-label">
      <span className="ea-label-txt">{label}</span>
      <input className="ea-glass-input" value={f[k]} onChange={set(k)} {...props} />
    </label>
  );

  const googleBlock = (
    <div style={{ marginBottom: '14px' }}>
      {GOOGLE_ID ? (
        <div ref={gRef} className="ea-google-slot" />
      ) : (
        <button
          type="button"
          className="ea-google-btn"
          onClick={() => setErr('الدخول عبر Google غير مفعّل بعد — يحتاج المدير لإضافة NEXT_PUBLIC_GOOGLE_CLIENT_ID في إعدادات الموقع.')}
        >
          <svg width="18" height="18" viewBox="0 0 48 48">
            <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.9 2.4 30.4 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
            <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z" />
            <path fill="#FBBC05" d="M10.5 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.9-6.1z" />
            <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
          </svg>
          {tab === 'register' ? 'التسجيل عبر Google' : 'الدخول عبر Google'}
        </button>
      )}
      <div className="ea-divider">
        <span /> أو بالبريد وكلمة المرور <span />
      </div>
    </div>
  );

  return (
    <div className="ea-wrap">
      <style>{`
        .ea-wrap { width: 100%; }
        .ea-tabs {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 6px;
          padding: 5px;
          margin-bottom: 18px;
          border-radius: 16px;
          background: rgba(255, 255, 255, 0.04);
          border: 1px solid rgba(255, 255, 255, 0.08);
        }
        .ea-tab {
          padding: 10px 8px;
          border: 1px solid transparent;
          border-radius: 12px;
          background: transparent;
          color: #a1a1aa;
          font-size: 13.5px;
          font-weight: 600;
          font-family: inherit;
          cursor: pointer;
          transition: all .22s ease;
        }
        .ea-tab:hover { color: #f4f4f5; background: rgba(255, 255, 255, 0.04); }
        .ea-tab.on {
          color: #f4f4f5;
          background: rgba(255, 255, 255, 0.10);
          border-color: rgba(255, 255, 255, 0.14);
          box-shadow: 0 6px 18px rgba(0, 0, 0, 0.28);
        }
        .ea-label { display: block; text-align: right; margin-bottom: 11px; }
        .ea-label-txt { display: block; font-size: 12px; color: #a1a1aa; margin-bottom: 6px; font-weight: 600; }
        .ea-glass-input {
          width: 100%;
          box-sizing: border-box;
          padding: 12px 14px;
          border-radius: 14px;
          border: 1px solid rgba(255, 255, 255, 0.10);
          background: rgba(255, 255, 255, 0.045);
          color: #f4f4f5;
          font-size: 15px;
          font-family: inherit;
          outline: none;
          transition: border-color .2s ease, background .2s ease, box-shadow .2s ease;
        }
        .ea-glass-input:focus {
          border-color: rgba(245, 158, 11, 0.65);
          background: rgba(255, 255, 255, 0.075);
          box-shadow: 0 0 0 4px rgba(245, 158, 11, 0.12);
        }
        .ea-glass-input::placeholder { color: #71717a; }
        .ea-guest-input {
          text-align: center;
          font-size: 15.5px;
          padding: 13px 16px;
          margin-bottom: 14px;
        }
        .ea-gold-btn {
          width: 100%;
          padding: 13px 16px;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          background: linear-gradient(135deg, #f59e0b, #d97706);
          color: #09090b;
          border: none;
          border-radius: 14px;
          font-size: 15.5px;
          font-weight: 700;
          font-family: inherit;
          cursor: pointer;
          box-shadow: 0 14px 30px -8px rgba(245, 158, 11, 0.45);
          transition: transform .18s ease, filter .18s ease, box-shadow .18s ease;
        }
        .ea-gold-btn:hover:not(:disabled) {
          filter: brightness(1.06);
          transform: translateY(-1px);
          box-shadow: 0 18px 34px -8px rgba(245, 158, 11, 0.55);
        }
        .ea-gold-btn:disabled { opacity: 0.65; cursor: not-allowed; }
        .ea-google-slot {
          width: 100%;
          min-height: 48px;
          display: flex;
          justify-content: center;
          align-items: center;
          padding: 4px;
          box-sizing: border-box;
          border: 1px solid rgba(255, 255, 255, 0.10);
          border-radius: 14px;
          background: rgba(255, 255, 255, 0.04);
        }
        .ea-google-btn {
          width: 100%;
          padding: 12px 14px;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 10px;
          background: rgba(255, 255, 255, 0.94);
          color: #1f2937;
          border: 1px solid rgba(255, 255, 255, 0.2);
          border-radius: 14px;
          font-size: 14.5px;
          font-weight: 600;
          font-family: inherit;
          cursor: pointer;
          box-sizing: border-box;
          transition: background .2s ease, transform .18s ease;
        }
        .ea-google-btn:hover { background: #ffffff; transform: translateY(-1px); }
        .ea-divider {
          display: flex;
          align-items: center;
          gap: 10px;
          margin: 14px 0 4px;
          color: #71717a;
          font-size: 12px;
        }
        .ea-divider span { flex: 1; height: 1px; background: rgba(255, 255, 255, 0.09); }
        .ea-perks {
          background: rgba(245, 158, 11, 0.08);
          border: 1px solid rgba(245, 158, 11, 0.22);
          border-radius: 14px;
          padding: 11px 14px;
          margin-bottom: 14px;
          text-align: right;
          font-size: 12.5px;
          line-height: 1.9;
          color: #e4e4e7;
        }
        .ea-err {
          color: #fca5a5;
          background: rgba(239, 68, 68, 0.12);
          border: 1px solid rgba(239, 68, 68, 0.26);
          border-radius: 12px;
          padding: 9px 12px;
          font-size: 13px;
          margin-bottom: 12px;
          text-align: right;
        }
        .ea-note { color: #a1a1aa; font-size: 12px; line-height: 1.8; margin-top: 12px; }
      `}</style>

      <div className="ea-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'guest'} className={`ea-tab ${tab === 'guest' ? 'on' : ''}`} onClick={() => { setTab('guest'); setErr(''); }}>زائر</button>
        <button type="button" role="tab" aria-selected={tab === 'login'} className={`ea-tab ${tab === 'login' ? 'on' : ''}`} onClick={() => { setTab('login'); setErr(''); }}>تسجيل الدخول</button>
        <button type="button" role="tab" aria-selected={tab === 'register'} className={`ea-tab ${tab === 'register' ? 'on' : ''}`} onClick={() => { setTab('register'); setErr(''); }}>حساب جديد</button>
      </div>

      {tab === 'guest' && (
        <>
          <input
            id="entryNameInput"
            className="ea-glass-input ea-guest-input"
            placeholder="اكتب اسمك هنا..."
            value={visitorName}
            onChange={(e) => setVisitorName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && onGuestEnter()}
          />
          <button onClick={onGuestEnter} disabled={entering} className="ea-gold-btn">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#09090b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
              <circle cx="12" cy="13" r="4" />
            </svg>
            {entering ? '...جاري الدخول' : 'دخول المعرض'}
          </button>
          <p className="ea-note">
            الدخول كزائر يكفي لتصفّح المعرض. للتفاعل الكامل (كتابة رسائل تظهر مباشرة){' '}
            <a href="#" onClick={(e) => { e.preventDefault(); setTab('register'); }} style={{ color: '#f59e0b', fontWeight: 600 }}>
              أنشئ حساباً مجانياً
            </a>.
          </p>
        </>
      )}

      {tab === 'login' && (
        <form onSubmit={(e) => { e.preventDefault(); doLogin(); }}>
          {googleBlock}
          {field('اسم المستخدم أو البريد الإلكتروني', 'identifier', { autoComplete: 'username', dir: 'ltr', style: { textAlign: 'left' } })}
          {field('كلمة المرور', 'password', { type: 'password', autoComplete: 'current-password', dir: 'ltr', style: { textAlign: 'left' } })}
          {err && <div className="ea-err">{err}</div>}
          <button type="submit" disabled={busy} className="ea-gold-btn">{busy ? '...جاري الدخول' : 'دخول'}</button>
          <p className="ea-note">الإداريون يدخلون من هنا أيضاً باسم المستخدم أو البريد.</p>
        </form>
      )}

      {tab === 'register' && (
        <form onSubmit={(e) => { e.preventDefault(); doRegister(); }}>
          <div className="ea-perks">
            <b style={{ color: '#f59e0b' }}>مزايا التسجيل:</b>
            <div>✓ التفاعل في المعرض: رسائلك في الدردشة تظهر فوراً دون انتظار الموافقة</div>
            <div>✓ حسابك محفوظ: تبقى مسجّلاً دخولك دون إعادة كتابة اسمك</div>
            <div>✓ هوية معروفة بشارة «عضو» بين الزوار</div>
          </div>
          {googleBlock}
          {field('الاسم الثلاثي الحقيقي', 'fullName', { placeholder: 'مثال: محمد أحمد العتيبي', autoComplete: 'name', maxLength: 80 })}
          {field('اسم المستخدم (إنجليزي)', 'username', { dir: 'ltr', autoComplete: 'username', maxLength: 24, placeholder: 'username', style: { textAlign: 'left' } })}
          {field('البريد الإلكتروني', 'email', { type: 'email', dir: 'ltr', autoComplete: 'email', placeholder: 'name@example.com', style: { textAlign: 'left' } })}
          {field('كلمة المرور (8 أحرف على الأقل، حروف وأرقام)', 'password', { type: 'password', dir: 'ltr', autoComplete: 'new-password', style: { textAlign: 'left' } })}
          {field('تأكيد كلمة المرور', 'password2', { type: 'password', dir: 'ltr', autoComplete: 'new-password', style: { textAlign: 'left' } })}
          {err && <div className="ea-err">{err}</div>}
          <button type="submit" disabled={busy} className="ea-gold-btn">{busy ? '...جاري التسجيل' : 'إنشاء الحساب'}</button>
        </form>
      )}
    </div>
  );
}