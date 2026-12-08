import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, EyeOff, Lock, Mail, User } from 'lucide-react';
import toast from 'react-hot-toast';
import { Logo } from '../components/ui/Logo.jsx';
import { useAuth } from '../stores/authStore.js';
import styles from './AuthPage.module.css';

const DEMO_ACCOUNTS = [
  ['son@sonchat.dev', 'Chu Văn Sơn'],
  ['lan@sonchat.dev', 'Nguyễn Thị Lan'],
  ['minh@sonchat.dev', 'Trần Đức Minh'],
];

function Field({ icon: Icon, error, children }) {
  return (
    <div className={`${styles.field} ${error ? styles.invalid : ''}`}>
      <Icon size={18} className={styles.fieldIcon} />
      {children}
    </div>
  );
}

export function AuthPage({ mode }) {
  const isSignup = mode === 'signup';
  const [form, setForm] = useState({ fullName: '', email: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const update = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (isSignup && form.fullName.trim().length < 2) return setError({ field: 'fullName', message: 'Họ tên phải có ít nhất 2 ký tự' });
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) return setError({ field: 'email', message: 'Email không hợp lệ' });
    if (form.password.length < (isSignup ? 6 : 1)) {
      return setError({ field: 'password', message: isSignup ? 'Mật khẩu phải có ít nhất 6 ký tự' : 'Vui lòng nhập mật khẩu' });
    }

    setSubmitting(true);
    try {
      if (isSignup) {
        await useAuth.getState().signup(form);
        toast.success('Chào mừng bạn đến với SonChat!');
      } else {
        await useAuth.getState().signin({ email: form.email, password: form.password });
      }
    } catch (err) {
      setError({ field: err.details?.field, message: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  const fillDemo = (email) => setForm((f) => ({ ...f, email, password: '123456' }));

  return (
    <div className={styles.page}>
      <section className={styles.hero} aria-hidden="true">
        <div className={styles.heroInner}>
          <Logo size={40} />
          <h1>
            Kết nối tức thì
            <br />
            với những người <span>bạn quý.</span>
          </h1>
          <p>Nhắn tin, chia sẻ khoảnh khắc và gọi video — nhanh, đẹp, riêng tư.</p>
          <div className={styles.bubbles}>
            <div className={`${styles.bubble} ${styles.left}`}>Tối nay đi cà phê không? ☕</div>
            <div className={`${styles.bubble} ${styles.right}`}>Đi chứ! 8h nhé 🙌</div>
            <div className={`${styles.bubble} ${styles.left}`}>
              <span className={styles.typing}>
                <i />
                <i />
                <i />
              </span>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.panel}>
        <form className={styles.card} onSubmit={submit} noValidate>
          <div className={styles.mobileLogo}>
            <Logo size={34} />
          </div>
          <h2>{isSignup ? 'Tạo tài khoản' : 'Chào mừng trở lại'}</h2>
          <p className="muted">{isSignup ? 'Chỉ mất vài giây để bắt đầu.' : 'Đăng nhập để tiếp tục trò chuyện.'}</p>

          {isSignup && (
            <Field icon={User} error={error?.field === 'fullName'}>
              <input className="input" placeholder="Họ và tên" value={form.fullName} onChange={update('fullName')} autoComplete="name" autoFocus />
            </Field>
          )}
          <Field icon={Mail} error={error?.field === 'email'}>
            <input
              className="input"
              type="email"
              placeholder="Email"
              value={form.email}
              onChange={update('email')}
              autoComplete="email"
              autoFocus={!isSignup}
            />
          </Field>
          <Field icon={Lock} error={error?.field === 'password'}>
            <input
              className="input"
              type={showPassword ? 'text' : 'password'}
              placeholder="Mật khẩu"
              value={form.password}
              onChange={update('password')}
              autoComplete={isSignup ? 'new-password' : 'current-password'}
            />
            <button type="button" className={styles.reveal} onClick={() => setShowPassword((v) => !v)} aria-label="Hiện mật khẩu">
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </Field>

          {error && <div className={styles.error}>{error.message}</div>}

          <button className="btn btn-primary btn-block" style={{ height: 46 }} disabled={submitting}>
            {submitting ? <span className="spinner" style={{ width: 18, height: 18, borderColor: 'rgba(255,255,255,.4)', borderTopColor: '#fff' }} /> : isSignup ? 'Đăng ký' : 'Đăng nhập'}
          </button>

          <p className={styles.switch}>
            {isSignup ? 'Đã có tài khoản? ' : 'Chưa có tài khoản? '}
            <Link to={isSignup ? '/signin' : '/signup'}>{isSignup ? 'Đăng nhập' : 'Đăng ký ngay'}</Link>
          </p>

          {!isSignup && import.meta.env.DEV && (
            <div className={styles.demo}>
              <span>Tài khoản demo (mật khẩu 123456)</span>
              <div>
                {DEMO_ACCOUNTS.map(([email, name]) => (
                  <button type="button" key={email} onClick={() => fillDemo(email)}>
                    {name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </form>
      </section>
    </div>
  );
}
