import { useCallback, useEffect, useState } from 'react';
import { api, getToken, setToken, money, fmt, downloadCsv } from './api';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const today = (): string => new Date().toISOString().slice(0, 10);
const STATUS_AR: Record<string, string> = { paid: 'دفع', partial: 'جزئي', late: 'دفع متأخرًا', missed: 'فائت', due: 'مستحق', upcoming: 'قادم' };
const CIRCLE_AR: Record<string, string> = { draft: 'مسودة', active: 'جارية', completed: 'مكتملة' };
const MODE_AR: Record<string, string> = { fixed: 'ترتيب ثابت', lottery: 'قرعة', need: 'أولوية الحاجة' };

function useHashRoute(): [string, (r: string) => void] {
  const [route, setRoute] = useState(location.hash.replace('#', '') || '/');
  useEffect(() => {
    const fn = () => setRoute(location.hash.replace('#', '') || '/');
    addEventListener('hashchange', fn);
    return () => removeEventListener('hashchange', fn);
  }, []);
  return [route, (r: string) => { location.hash = r; }];
}

export default function App() {
  const [route, go] = useHashRoute();
  const [user, setUser] = useState<Any>(null);
  const [toast, setToast] = useState('');
  const [toastErr, setToastErr] = useState(false);
  const say = useCallback((msg: string, err = false) => {
    setToast(msg); setToastErr(err);
    setTimeout(() => setToast(''), 3600);
  }, []);
  useEffect(() => {
    if (getToken()) api('GET', '/api/me').then((d) => setUser(d.user)).catch(() => setToken(''));
  }, []);
  const ctx = { go, say, user, setUser };

  if (route.startsWith('/circle/')) return <><MemberView code={route.split('/')[2]} say={say} />{toast && <div className={`toast ${toastErr ? 'error' : ''}`}>{toast}</div>}</>;
  if (!user) {
    return <>{route === '/login' || route === '/register'
      ? <AuthPage mode={route.slice(1)} {...ctx} />
      : <Landing go={go} />}{toast && <div className={`toast ${toastErr ? 'error' : ''}`}>{toast}</div>}</>;
  }
  const page = route.split('/')[1] || 'dashboard';
  const id = Number(route.split('/')[2] || 0);
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><span className="coin">ج</span> جمعية</div>
        <div className="school">{user.name}</div>
        {[['dashboard', '🏠 لوحة التحكم'], ['circles', '🪙 الجمعيات'], ['members', '👥 الأعضاء'], ['reports', '📊 التقارير'], ['settings', '⚙️ الإعدادات']].map(([r, label]) => (
          <button key={r} className={`nav-btn ${page === r || (r === 'circles' && (page === 'circle-detail' || page === 'round' || page === 'lottery')) ? 'active' : ''}`} onClick={() => go('/' + r)}>{label}</button>
        ))}
        <button className="nav-btn" onClick={() => { setToken(''); setUser(null); go('/'); }}>🚪 خروج</button>
      </aside>
      <main className="main">
        {page === 'dashboard' && <Dashboard {...ctx} />}
        {page === 'circles' && <Circles {...ctx} />}
        {page === 'circle-detail' && <CircleDetail id={id} {...ctx} />}
        {page === 'round' && <RoundDetail id={id} {...ctx} />}
        {page === 'lottery' && <Lottery id={id} {...ctx} />}
        {page === 'members' && <Members {...ctx} />}
        {page === 'reports' && <Reports {...ctx} />}
        {page === 'settings' && <Settings {...ctx} />}
      </main>
      {toast && <div className={`toast ${toastErr ? 'error' : ''}`}>{toast}</div>}
    </div>
  );
}

function Landing({ go }: Any) {
  return (
    <div>
      <header className="hero">
        <div className="logo">🪙</div>
        <h1>جمعية · Jam3iya</h1>
        <p>الجمعية الدوّارة اللي بتعرفها كل حارة — بدون دفتر وبدون خلافات. أدوار واضحة، قرعة عادلة قابلة للتحقق، تتبع دفعات، وسجل شفاف كل عضو بيقدر يراجعه.</p>
        <div className="row" style={{ justifyContent: 'center' }}>
          <button className="btn amber" onClick={() => go('/register')}>ابدأ جمعيتك</button>
          <button className="btn ghost" onClick={() => go('/login')}>دخول</button>
        </div>
        <p className="small" style={{ marginTop: '1rem' }}>للتجربة: demo@jam3iya.app / demo1234 — بيانات خيالية</p>
      </header>
      <div className="wrap">
        <div className="disclaimer" style={{ marginBottom: '1.2rem' }}>
          ⚖️ <b>تنبيه مهم:</b> جمعية أداة <b>توثيق وتنظيم فقط</b> — لا تحتفظ بالمال ولا تحوّله ولا تقدّم أي خدمة مالية. المال يبقى بين الأعضاء والمنظّم كما هو متعارف، والنظام يسجّل ما اتفقتم عليه. لا فوائد ولا مزايدات.
        </div>
        <div className="grid cols-3">
          {[['🔄', 'أدوار واضحة', 'ترتيب ثابت، قرعة علنية، أو أولوية حاجة — كل عضو يعرف دوره وتاريخ استلامه من أول يوم.'],
            ['🎲', 'قرعة قابلة للتحقق', 'بذرة علنية وخوارزمية حتمية: أي شخص يعيد القرعة ويحصل على نفس النتيجة. لا مجال للتلاعب.'],
            ['⛓️', 'سجل بسلسلة بصمات', 'كل دفعة وتسليم يُختم ببصمة مرتبطة بما قبلها — أي تعديل لاحق ينكشف فورًا.'],
            ['⭐', 'درجة موثوقية', 'من يدفع بالموعد دائمًا تظهر سمعته بالأرقام، فيسهل بناء جمعيات جديدة بثقة.'],
            ['📱', 'صفحة العضو', 'كل عضو يرى جدوله ودفعاته ودوره برمز الجمعية ورقم تلفونه — دون كشف بيانات غيره.'],
            ['🔔', 'تذكيرات ومتأخرات', 'قائمة متأخرات واضحة وتذكيرات مسجلة، بدل الرسائل المحرجة والمفاجآت.']].map(([icon, t, d]) => (
            <div className="card" key={t}><div className="feature-icon">{icon}</div><h3>{t}</h3><p className="muted">{d}</p></div>
          ))}
        </div>
        <p className="muted small" style={{ textAlign: 'center', marginTop: '2rem' }}>FutureMind Technologies · مفتوح المصدر برخصة MIT · من فلسطين 🇵🇸</p>
      </div>
    </div>
  );
}

function AuthPage({ mode, go, say, setUser }: Any) {
  const [form, setForm] = useState({ name: '', email: '', password: '', city: '' });
  const submit = async () => {
    try {
      const d = await api('POST', `/api/auth/${mode}`, form);
      setToken(d.token); setUser(d.user); go('/dashboard');
    } catch (e) { say((e as Error).message, true); }
  };
  return (
    <div className="wrap" style={{ maxWidth: 460 }}>
      <div className="card" style={{ marginTop: '3rem' }}>
        <h2 style={{ textAlign: 'center' }}>🪙 {mode === 'register' ? 'حساب منظّم جديد' : 'تسجيل الدخول'}</h2>
        {mode === 'register' && <><label>الاسم</label><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></>}
        <label style={{ marginTop: '.7rem' }}>البريد الإلكتروني</label>
        <input type="email" dir="ltr" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        <label style={{ marginTop: '.7rem' }}>كلمة المرور</label>
        <input type="password" dir="ltr" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        {mode === 'register' && <><label style={{ marginTop: '.7rem' }}>المدينة</label><input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></>}
        <button className="btn" style={{ width: '100%', marginTop: '1.1rem' }} onClick={submit}>{mode === 'register' ? 'إنشاء الحساب' : 'دخول'}</button>
        <p className="small muted" style={{ textAlign: 'center' }}>
          {mode === 'register' ? <a href="#/login">عندي حساب</a> : <a href="#/register">حساب جديد</a>} · <a href="#/">الرئيسية</a>
        </p>
      </div>
    </div>
  );
}

function Dashboard({ go, say }: Any) {
  const [d, setD] = useState<Any>(null);
  useEffect(() => { api('GET', '/api/dashboard').then(setD).catch((e) => say(e.message, true)); }, [say]);
  if (!d) return <p className="muted">جارٍ التحميل…</p>;
  return (
    <div className="grid" style={{ gap: '1.2rem' }}>
      <h1>لوحة التحكم</h1>
      <div className="grid cols-4">
        <div className="card"><div className="muted small">جمعيات جارية</div><div className="kpi">{fmt(d.active_circles)}</div></div>
        <div className="card"><div className="muted small">أعضاء</div><div className="kpi">{fmt(d.total_members)}</div></div>
        <div className="card"><div className="muted small">جُمع هذا الشهر</div><div className="kpi">{money(d.collected_month_minor)}</div></div>
        <div className="card"><div className="muted small">متأخرات</div><div className="kpi" style={{ color: d.arrears.length ? 'var(--red)' : undefined }}>{fmt(d.arrears.length)}</div></div>
      </div>
      <div className="grid cols-2">
        <div className="card">
          <div className="spread"><h3>🪙 جمعياتي</h3><button className="btn small" onClick={() => go('/circles')}>الكل</button></div>
          {d.circles.length === 0 && <p className="empty">لا جمعيات بعد — أنشئ أول جمعية</p>}
          {d.circles.map((c: Any) => (
            <div key={c.id} className="spread" style={{ padding: '.45rem 0', borderBottom: '1px solid var(--line)' }}>
              <span><a href={`#/circle-detail/${c.id}`}>{c.name}</a> <span className="badge">{CIRCLE_AR[c.status]}</span></span>
              <span className="small muted">{fmt(c.member_count)} عضو · صحة {fmt(c.health)}%</span>
            </div>
          ))}
        </div>
        <div className="card">
          <h3>⏰ تسليمات قادمة</h3>
          {d.upcoming_payouts.length === 0 && <p className="empty">لا تسليمات قادمة</p>}
          {d.upcoming_payouts.map((r: Any) => (
            <div key={r.id} className="spread" style={{ padding: '.45rem 0', borderBottom: '1px solid var(--line)' }}>
              <span>{r.recipient_name} <span className="muted small">({r.circle_name} · جولة {fmt(r.idx)})</span></span>
              <span className="small">{r.due_date} · <b>{money(r.payout_minor, r.currency)}</b></span>
            </div>
          ))}
        </div>
      </div>
      <div className="grid cols-2">
        <div className="card">
          <h3>⚠️ متأخرات</h3>
          {d.arrears.length === 0 && <p className="empty">لا متأخرات 🎉</p>}
          {d.arrears.map((a: Any, i: number) => (
            <div key={i} className="spread" style={{ padding: '.45rem 0', borderBottom: '1px solid var(--line)' }}>
              <span>{a.member_name} <span className="muted small">({a.circle_name})</span></span>
              <b style={{ color: 'var(--red)' }}>{money(a.arrears_minor, a.currency)}</b>
            </div>
          ))}
        </div>
        <div className="card">
          <h3>⭐ الأكثر موثوقية</h3>
          {d.leaderboard.map((p: Any, i: number) => (
            <div key={i} className="spread" style={{ padding: '.45rem 0', borderBottom: '1px solid var(--line)' }}>
              <span>{p.name} <span className="badge green">{p.reliability.bandAr}</span></span>
              <b>{fmt(p.reliability.score)}/100</b>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Circles({ go, say }: Any) {
  const [circles, setCircles] = useState<Any[]>([]);
  const [form, setForm] = useState({ name: '', contribution: '', frequency: 'monthly', start_date: today(), mode: 'fixed', grace_days: 5, fee_percent: 0 });
  const load = useCallback(() => { api('GET', '/api/circles').then((d) => setCircles(d.circles)).catch((e) => say(e.message, true)); }, [say]);
  useEffect(load, [load]);
  const create = async () => {
    try {
      const d = await api('POST', '/api/circles', { ...form, contribution_minor: Math.round(Number(form.contribution) * 100) });
      say('أُنشئت الجمعية — أضف الأعضاء'); go(`/circle-detail/${d.circle.id}`);
    } catch (e) { say((e as Error).message, true); }
  };
  return (
    <div className="grid" style={{ gap: '1.2rem' }}>
      <h1>الجمعيات</h1>
      <div className="card">
        <h3>جمعية جديدة</h3>
        <div className="form-grid">
          <div><label>الاسم</label><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="جمعية الحارة" /></div>
          <div><label>مساهمة العضو بالجولة (₪)</label><input type="number" value={form.contribution} onChange={(e) => setForm({ ...form, contribution: e.target.value })} /></div>
          <div><label>التكرار</label><select value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })}><option value="monthly">شهري</option><option value="weekly">أسبوعي</option></select></div>
          <div><label>تاريخ البدء</label><input type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} /></div>
          <div><label>طريقة الأدوار</label><select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}><option value="fixed">ترتيب ثابت</option><option value="lottery">قرعة علنية</option><option value="need">أولوية الحاجة</option></select></div>
          <div><label>أيام سماح</label><input type="number" value={form.grace_days} onChange={(e) => setForm({ ...form, grace_days: Number(e.target.value) })} /></div>
          <div><label>رسوم منظّم % (اختياري، معلنة)</label><input type="number" value={form.fee_percent} onChange={(e) => setForm({ ...form, fee_percent: Number(e.target.value) })} /></div>
        </div>
        <button className="btn" style={{ marginTop: '1rem' }} onClick={create}>إنشاء</button>
      </div>
      <div className="grid cols-3">
        {circles.map((c) => (
          <div className="card" key={c.id}>
            <div className="spread"><h3 style={{ margin: 0 }}>{c.name}</h3><span className="badge">{CIRCLE_AR[c.status]}</span></div>
            <p className="muted small">{MODE_AR[c.mode]} · {c.frequency === 'monthly' ? 'شهري' : 'أسبوعي'} · رمز <b dir="ltr">{c.code}</b></p>
            <p>المساهمة <b>{money(c.contribution_minor, c.currency)}</b> · الاستلام <b>{money(c.payout_minor, c.currency)}</b></p>
            <div className="bar"><div style={{ width: `${c.round_count ? (c.paid_out_rounds / c.round_count) * 100 : 0}%` }} /></div>
            <p className="small muted">{fmt(c.member_count)} عضو · سُلّم {fmt(c.paid_out_rounds)}/{fmt(c.round_count)} · صحة {fmt(c.health)}%</p>
            <button className="btn small" onClick={() => go(`/circle-detail/${c.id}`)}>فتح</button>
          </div>
        ))}
      </div>
    </div>
  );
}

function CircleDetail({ id, go, say }: Any) {
  const [d, setD] = useState<Any>(null);
  const [member, setMember] = useState({ name: '', phone: '', need_note: '' });
  const [swap, setSwap] = useState({ a: '', b: '' });
  const load = useCallback(() => { api('GET', `/api/circles/${id}`).then(setD).catch((e) => say(e.message, true)); }, [id, say]);
  useEffect(load, [load]);
  if (!d) return <p className="muted">جارٍ التحميل…</p>;
  const c = d.circle;
  const act = async (fn: () => Promise<Any>, msg: string) => {
    try { await fn(); say(msg); load(); } catch (e) { say((e as Error).message, true); }
  };
  return (
    <div className="grid" style={{ gap: '1.2rem' }}>
      <div className="spread">
        <h1 style={{ margin: 0 }}>{c.name} <span className="badge">{CIRCLE_AR[c.status]}</span></h1>
        <div className="row">
          {c.mode === 'lottery' && c.status !== 'draft' && <button className="btn ghost small" onClick={() => go(`/lottery/${c.id}`)}>🎲 القرعة</button>}
          <button className="btn ghost small" onClick={() => downloadCsv(`/api/circles/${c.id}/ledger.csv`, 'ledger.csv')}>⬇️ السجل CSV</button>
          <button className="btn ghost small" onClick={() => window.print()}>🖨️ كشف</button>
        </div>
      </div>
      <div className="grid cols-4">
        <div className="card"><div className="muted small">المساهمة</div><div className="kpi">{money(c.contribution_minor, c.currency)}</div></div>
        <div className="card"><div className="muted small">مبلغ الاستلام</div><div className="kpi">{money(c.payout_minor, c.currency)}</div></div>
        <div className="card"><div className="muted small">جُمع حتى الآن</div><div className="kpi">{money(c.collected_minor, c.currency)}</div></div>
        <div className="card"><div className="muted small">صحة الجمعية</div><div className="kpi">{fmt(c.health)}%</div></div>
      </div>
      <p className="small muted">رمز الأعضاء: <b dir="ltr">{c.code}</b> — يشاركه العضو مع رقم تلفونه في صفحة <span dir="ltr">#/circle/{c.code}</span> · {MODE_AR[c.mode]} · سماح {fmt(c.grace_days)} أيام{c.fee_percent > 0 ? ` · رسوم منظّم معلنة ${fmt(c.fee_percent)}%` : ''}</p>

      {c.status === 'draft' && (
        <div className="card">
          <h3>إضافة عضو</h3>
          <div className="form-grid">
            <div><label>الاسم</label><input value={member.name} onChange={(e) => setMember({ ...member, name: e.target.value })} /></div>
            <div><label>التلفون</label><input dir="ltr" value={member.phone} onChange={(e) => setMember({ ...member, phone: e.target.value })} placeholder="0599..." /></div>
            <div><label>ملاحظة حاجة (لأولوية الحاجة)</label><input value={member.need_note} onChange={(e) => setMember({ ...member, need_note: e.target.value })} /></div>
          </div>
          <div className="row" style={{ marginTop: '1rem' }}>
            <button className="btn" onClick={() => act(async () => { await api('POST', `/api/circles/${c.id}/members`, member); setMember({ name: '', phone: '', need_note: '' }); }, 'أُضيف العضو')}>إضافة</button>
            <button className="btn amber" disabled={d.members.length < 2} onClick={() => act(() => api('POST', `/api/circles/${c.id}/start`, {}), 'بدأت الجمعية 🎉')}>▶️ بدء الجمعية ({fmt(d.members.length)} عضو)</button>
          </div>
        </div>
      )}

      <div className="card table-wrap">
        <h3>الأعضاء والأدوار</h3>
        <table><thead><tr><th>الدور</th><th>العضو</th><th>التلفون</th><th>دفع حتى الآن</th><th>متأخرات</th><th>موثوقية</th><th>استلم؟</th><th /></tr></thead>
          <tbody>{d.members.map((m: Any) => (
            <tr key={m.id}>
              <td><span className="coin">{fmt(m.position)}</span></td><td>{m.name}</td><td dir="ltr">{m.phone}</td>
              <td>{money(m.paid_total_minor, c.currency)}</td>
              <td style={{ color: m.arrears_minor ? 'var(--red)' : undefined }}>{m.arrears_minor ? money(m.arrears_minor, c.currency) : '—'}</td>
              <td><span className={`badge ${m.reliability.score >= 75 ? 'green' : m.reliability.score >= 55 ? 'amber' : 'red'}`}>{fmt(m.reliability.score)} {m.reliability.bandAr}</span></td>
              <td>{m.received_payout ? '✅' : '⏳'}</td>
              <td>{c.status === 'draft' && <button className="btn danger small" onClick={() => act(() => api('DELETE', `/api/members/${m.id}`), 'أُزيل')}>إزالة</button>}</td>
            </tr>))}</tbody></table>
        {c.status === 'active' && (
          <div className="row" style={{ marginTop: '1rem' }}>
            <span className="small muted">تبديل دورين (قبل الاستلام):</span>
            <select style={{ width: 180 }} value={swap.a} onChange={(e) => setSwap({ ...swap, a: e.target.value })}><option value="">العضو الأول</option>{d.members.map((m: Any) => <option key={m.id} value={m.id}>{m.name} (دور {m.position})</option>)}</select>
            <select style={{ width: 180 }} value={swap.b} onChange={(e) => setSwap({ ...swap, b: e.target.value })}><option value="">العضو الثاني</option>{d.members.map((m: Any) => <option key={m.id} value={m.id}>{m.name} (دور {m.position})</option>)}</select>
            <button className="btn ghost small" onClick={() => act(() => api('POST', `/api/circles/${c.id}/swap`, { member_a: Number(swap.a), member_b: Number(swap.b) }), 'تم التبديل')}>تبديل</button>
            <button className="btn ghost small" onClick={() => act(() => api('POST', `/api/circles/${c.id}/remind`, {}), 'سُجّلت التذكيرات')}>🔔 تذكير المتأخرين</button>
          </div>
        )}
      </div>

      {d.rounds.length > 0 && (
        <div className="card table-wrap">
          <h3>الجولات</h3>
          <table><thead><tr><th>الجولة</th><th>الاستحقاق</th><th>المستلم</th><th>المبلغ</th><th>جُمع</th><th>دفع</th><th>التسليم</th><th /></tr></thead>
            <tbody>{d.rounds.map((r: Any) => (
              <tr key={r.id}>
                <td>{fmt(r.idx)}</td><td>{r.due_date}</td><td>{r.recipient_name}</td><td>{money(r.payout_minor, c.currency)}</td>
                <td>{money(r.collected_minor, c.currency)}</td><td>{fmt(r.paid_members)}/{fmt(d.members.length)}</td>
                <td>{r.payout_status === 'paid' ? <span className="badge green">سُلّم {r.payout_date}</span> : <span className="badge amber">بانتظار</span>}</td>
                <td><button className="btn small" onClick={() => go(`/round/${r.id}`)}>إدارة</button></td>
              </tr>))}</tbody></table>
        </div>
      )}

      <div className="card">
        <h3>⛓️ السجل الشفاف {d.ledger_verify.ok ? <span className="badge green">سليم ✓</span> : <span className="badge red">مكسور عند {d.ledger_verify.brokenAt}</span>}</h3>
        {d.ledger.length === 0 && <p className="empty">يبدأ السجل عند بدء الجمعية</p>}
        {d.ledger.map((e: Any) => (
          <div key={e.seq} className="spread small" style={{ padding: '.35rem 0', borderBottom: '1px solid var(--line)' }}>
            <span>#{fmt(e.seq)} {e.type}</span>
            <span className="muted" dir="ltr" style={{ fontFamily: 'monospace' }}>{String(e.hash).slice(0, 12)}…</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function RoundDetail({ id, go, say }: Any) {
  const [d, setD] = useState<Any>(null);
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [receipt, setReceipt] = useState<Any>(null);
  const load = useCallback(() => { api('GET', `/api/rounds/${id}`).then(setD).catch((e) => say(e.message, true)); }, [id, say]);
  useEffect(load, [load]);
  if (!d) return <p className="muted">جارٍ التحميل…</p>;
  const { round, circle } = d;
  const pay = async (memberId: number, remaining: number) => {
    const amount = amounts[memberId] ? Math.round(Number(amounts[memberId]) * 100) : remaining;
    try {
      await api('POST', `/api/rounds/${id}/payments`, { member_id: memberId, amount_minor: amount, paid_date: today(), method: 'cash' });
      say('سُجّلت الدفعة'); load();
    } catch (e) { say((e as Error).message, true); }
  };
  const payout = async () => {
    try {
      const r = await api('POST', `/api/rounds/${id}/payout`, { payout_date: today(), method: 'cash' });
      setReceipt(r); say('تم التسليم 🎉'); load();
    } catch (e) { say((e as Error).message, true); }
  };
  return (
    <div className="grid" style={{ gap: '1.2rem' }}>
      <div className="spread">
        <h1 style={{ margin: 0 }}>جولة {fmt(round.idx)} — {circle.name}</h1>
        <button className="btn ghost small" onClick={() => go(`/circle-detail/${circle.id}`)}>← الجمعية</button>
      </div>
      <div className="card">
        <p>الاستحقاق <b>{round.due_date}</b> · المستلم <b>{d.checklist.find((x: Any) => x.position === round.idx)?.name || ''}</b> · مبلغ التسليم <b>{money(round.payout_minor, circle.currency)}</b>
          {round.payout_status === 'paid' ? <span className="badge green" style={{ marginInlineStart: '.6rem' }}>سُلّم {round.payout_date}</span> : <span className="badge amber" style={{ marginInlineStart: '.6rem' }}>لم يُسلّم بعد</span>}</p>
        {round.payout_status !== 'paid' && <button className="btn amber" onClick={payout}>✅ تأكيد التسليم للمستلم</button>}
        {receipt && (
          <div className="card" style={{ marginTop: '1rem', textAlign: 'center' }}>
            <h3>إيصال تسليم — {circle.name}</h3>
            <p>استلم <b>{receipt.recipient}</b> مبلغ <b>{money(receipt.amount_minor, receipt.currency)}</b> (جولة {fmt(round.idx)})</p>
            {receipt.qr && <img src={receipt.qr} alt="QR" width={150} />}
            <div><button className="btn small" onClick={() => window.print()}>🖨️ طباعة الإيصال</button></div>
          </div>
        )}
      </div>
      <div className="card table-wrap">
        <h3>قائمة الدفعات</h3>
        <table><thead><tr><th>الدور</th><th>العضو</th><th>المطلوب</th><th>دفع</th><th>الحالة</th><th>تسجيل دفعة (₪)</th><th /></tr></thead>
          <tbody>{d.checklist.map((x: Any) => (
            <tr key={x.member_id}>
              <td>{fmt(x.position)}</td><td>{x.name}</td><td>{money(x.expected_minor, circle.currency)}</td><td>{money(x.paid_minor, circle.currency)}</td>
              <td><span className={`badge ${x.status === 'paid' ? 'green' : x.status === 'missed' ? 'red' : 'amber'}`}>{STATUS_AR[x.status]}{x.days_late ? ` (${fmt(x.days_late)} يوم)` : ''}</span></td>
              <td>{x.remaining_minor > 0 && <input className="score-input" type="number" placeholder={String(x.remaining_minor / 100)} value={amounts[x.member_id] || ''} onChange={(e) => setAmounts({ ...amounts, [x.member_id]: e.target.value })} />}</td>
              <td>{x.remaining_minor > 0 && <button className="btn small" onClick={() => pay(x.member_id, x.remaining_minor)}>تسجيل</button>}</td>
            </tr>))}</tbody></table>
      </div>
      <div className="card table-wrap">
        <h3>دفعات مسجلة</h3>
        {d.payments.length === 0 && <p className="empty">لا دفعات بعد</p>}
        <table><tbody>{d.payments.map((p: Any) => (
          <tr key={p.id}><td>{p.member_name}</td><td>{money(p.amount_minor, circle.currency)}</td><td>{p.paid_date}</td><td>{p.method === 'transfer' ? 'تحويل' : 'نقدًا'}</td>
            <td><button className="btn danger small" onClick={async () => { await api('DELETE', `/api/payments/${p.id}`); say('أُلغيت (وسُجّل الإلغاء في السجل)'); load(); }}>إلغاء</button></td></tr>
        ))}</tbody></table>
      </div>
    </div>
  );
}

function Lottery({ id, go, say }: Any) {
  const [d, setD] = useState<Any>(null);
  const [shown, setShown] = useState(0);
  const [verify, setVerify] = useState<Any>(null);
  useEffect(() => { api('GET', `/api/circles/${id}`).then(setD).catch((e) => say(e.message, true)); }, [id, say]);
  useEffect(() => {
    if (!d) return;
    setShown(0);
    const t = setInterval(() => setShown((s) => {
      if (s >= d.members.length) { clearInterval(t); return s; }
      return s + 1;
    }), 450);
    return () => clearInterval(t);
  }, [d]);
  if (!d) return <p className="muted">جارٍ التحميل…</p>;
  const ordered = [...d.members].sort((a: Any, b: Any) => a.position - b.position);
  return (
    <div className="grid" style={{ gap: '1.2rem' }}>
      <div className="spread"><h1 style={{ margin: 0 }}>🎲 قرعة {d.circle.name}</h1>
        <button className="btn ghost small" onClick={() => go(`/circle-detail/${id}`)}>← الجمعية</button></div>
      <div className="card" style={{ textAlign: 'center' }}>
        <p className="muted">البذرة العلنية: <b dir="ltr">{d.circle.draw_seed || '—'}</b></p>
        <div className="grid cols-4">
          {ordered.slice(0, shown).map((m: Any) => (
            <div key={m.id} className="card reveal"><span className="coin">{fmt(m.position)}</span><div style={{ marginTop: '.5rem', fontWeight: 700 }}>{m.name}</div></div>
          ))}
        </div>
        <div className="row" style={{ justifyContent: 'center', marginTop: '1.2rem' }}>
          <button className="btn" onClick={async () => {
            try { setVerify(await api('POST', `/api/circles/${id}/lottery/verify`, {})); }
            catch (e) { say((e as Error).message, true); }
          }}>🔍 إعادة القرعة والتحقق</button>
        </div>
        {verify && <p>{verify.verified ? <span className="badge green">✅ القرعة سليمة — نفس البذرة تعطي نفس الترتيب والبصمة مطابقة</span> : <span className="badge red">⚠️ البصمة غير مطابقة</span>}</p>}
        <p className="small muted">الخوارزمية حتمية (mulberry32 من بصمة البذرة): أي شخص يعيدها بنفس البذرة والأعضاء يحصل على الترتيب نفسه.</p>
      </div>
    </div>
  );
}

function Members({ say }: Any) {
  const [members, setMembers] = useState<Any[]>([]);
  const [q, setQ] = useState('');
  const load = useCallback(() => {
    api('GET', `/api/members?q=${encodeURIComponent(q)}`).then((d) => setMembers(d.members)).catch((e) => say(e.message, true));
  }, [q, say]);
  useEffect(load, [load]);
  return (
    <div className="grid" style={{ gap: '1.2rem' }}>
      <h1>الأعضاء</h1>
      <div className="card"><input placeholder="بحث بالاسم أو التلفون…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="card table-wrap">
        <table><thead><tr><th>العضو</th><th>التلفون</th><th>الجمعية</th><th>الدور</th><th>الموثوقية</th><th>الأسباب</th></tr></thead>
          <tbody>{members.map((m) => (
            <tr key={m.id}><td>{m.name}</td><td dir="ltr">{m.phone}</td><td>{m.circle_name}</td><td>{fmt(m.position)}</td>
              <td><span className={`badge ${m.reliability.score >= 75 ? 'green' : m.reliability.score >= 55 ? 'amber' : 'red'}`}>{fmt(m.reliability.score)} {m.reliability.bandAr}</span></td>
              <td className="small muted">{m.reliability.reasons.join(' · ')}</td></tr>
          ))}</tbody></table>
        {members.length === 0 && <p className="empty">لا أعضاء</p>}
      </div>
    </div>
  );
}

function Reports({ say }: Any) {
  const [notifs, setNotifs] = useState<Any[]>([]);
  const [auditRows, setAuditRows] = useState<Any[]>([]);
  useEffect(() => {
    api('GET', '/api/notifications').then((d) => setNotifs(d.notifications)).catch(() => undefined);
    api('GET', '/api/audit').then((d) => setAuditRows(d.audit)).catch(() => undefined);
  }, []);
  return (
    <div className="grid" style={{ gap: '1.2rem' }}>
      <h1>التقارير</h1>
      <div className="card row">
        <button className="btn" onClick={() => downloadCsv('/api/reports/summary.csv', 'jam3iya-summary.csv').catch((e) => say(e.message, true))}>⬇️ ملخص الجمعيات CSV</button>
        <span className="small muted">سجل كل جمعية يُنزَّل من صفحتها مع بصمات التحقق.</span>
      </div>
      <div className="grid cols-2">
        <div className="card"><h3>🔔 التذكيرات المسجلة</h3>
          {notifs.length === 0 && <p className="empty">لا تذكيرات</p>}
          {notifs.slice(0, 15).map((n) => <div key={n.id} className="small" style={{ padding: '.35rem 0', borderBottom: '1px solid var(--line)' }}><b>{n.title}</b> — {n.body} <span className="muted" dir="ltr">{n.recipient}</span></div>)}
          <p className="small muted">القناة الحالية: سجل فقط. واتساب/SMS قابلة للربط لاحقًا.</p>
        </div>
        <div className="card"><h3>🧾 سجل التدقيق</h3>
          {auditRows.slice(0, 15).map((a) => <div key={a.id} className="small" style={{ padding: '.35rem 0', borderBottom: '1px solid var(--line)' }}>{a.action} — {a.details} <span className="muted">{a.created_at}</span></div>)}
        </div>
      </div>
    </div>
  );
}

function Settings({ user, setUser, say }: Any) {
  const [form, setForm] = useState({ name: user.name, city: user.city || '', currency: user.currency || 'ILS' });
  return (
    <div className="grid" style={{ gap: '1.2rem', maxWidth: 560 }}>
      <h1>الإعدادات</h1>
      <div className="card">
        <label>الاسم</label><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <label style={{ marginTop: '.7rem' }}>المدينة</label><input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
        <label style={{ marginTop: '.7rem' }}>العملة الافتراضية</label>
        <select value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
          <option value="ILS">شيكل ₪</option><option value="JOD">دينار</option><option value="USD">دولار</option><option value="EGP">جنيه</option><option value="SAR">ريال</option>
        </select>
        <button className="btn" style={{ marginTop: '1rem' }} onClick={async () => {
          try { await api('PUT', '/api/settings', form); setUser({ ...user, ...form }); say('حُفظت الإعدادات'); }
          catch (e) { say((e as Error).message, true); }
        }}>حفظ</button>
      </div>
      <div className="disclaimer">⚖️ تذكير: جمعية أداة توثيق فقط — لا تحتفظ بالمال ولا تحوّله.</div>
    </div>
  );
}

function MemberView({ code, say }: Any) {
  const [phone, setPhone] = useState('');
  const [d, setD] = useState<Any>(null);
  const check = async () => {
    try { setD(await api('POST', `/api/public/circle/${code}`, { phone })); }
    catch (e) { say((e as Error).message, true); }
  };
  return (
    <div className="wrap" style={{ maxWidth: 720 }}>
      <h1 style={{ textAlign: 'center' }}>🪙 جمعيتي</h1>
      {!d ? (
        <div className="card">
          <p className="muted">أدخل رقم تلفونك المسجل في الجمعية <b dir="ltr">{code}</b> لترى جدولك ودفعاتك ودورك.</p>
          <label>رقم التلفون</label>
          <input dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0599..." />
          <button className="btn" style={{ width: '100%', marginTop: '1rem' }} onClick={check}>عرض جمعيتي</button>
        </div>
      ) : (
        <div className="grid" style={{ gap: '1rem' }}>
          <div className="card" style={{ textAlign: 'center' }}>
            <h2 style={{ margin: '.3rem' }}>{d.circle.name}</h2>
            <p>أهلًا {d.me.name} · دورك <span className="coin">{fmt(d.me.position)}</span></p>
            <div className="bar"><div style={{ width: `${d.progress.total_rounds ? (d.progress.paid_out / d.progress.total_rounds) * 100 : 0}%` }} /></div>
            <p className="small muted">سُلّم {fmt(d.progress.paid_out)} من {fmt(d.progress.total_rounds)} جولة · المساهمة {money(d.circle.contribution_minor, d.circle.currency)}</p>
          </div>
          <div className="card table-wrap">
            <h3>جدولي</h3>
            <table><thead><tr><th>الجولة</th><th>الاستحقاق</th><th>دفعت</th><th>الحالة</th><th /></tr></thead>
              <tbody>{d.schedule.map((s: Any) => (
                <tr key={s.idx} style={s.is_my_payout ? { background: '#fdf3d7' } : undefined}>
                  <td>{fmt(s.idx)}</td><td>{s.due_date}</td><td>{money(s.paid_minor, d.circle.currency)}</td>
                  <td><span className={`badge ${s.status === 'paid' ? 'green' : s.status === 'missed' ? 'red' : 'amber'}`}>{STATUS_AR[s.status]}</span></td>
                  <td>{s.is_my_payout && <b>🎉 دور استلامي: {money(s.payout_minor, d.circle.currency)} {s.payout_status === 'paid' ? '(استلمت ✅)' : ''}</b>}</td>
                </tr>))}</tbody></table>
          </div>
          <div className="card">
            <h3>الأعضاء (أحرف أولى فقط)</h3>
            <div className="row">{d.others.map((o: Any, i: number) => (
              <span key={i} className={`badge ${o.is_me ? 'amber' : o.received ? 'green' : ''}`}>{fmt(o.position)}. {o.initials}{o.received ? ' ✅' : ''}{o.is_me ? ' (أنا)' : ''}</span>
            ))}</div>
          </div>
        </div>
      )}
      <p className="small muted" style={{ textAlign: 'center', marginTop: '1.5rem' }}>جمعية · Jam3iya — أداة توثيق، المال بينكم كما اتفقتم</p>
    </div>
  );
}
