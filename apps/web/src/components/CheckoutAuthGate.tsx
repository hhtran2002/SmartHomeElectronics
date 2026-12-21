type Props = {
  selectedItemCount: number
}

export function CheckoutAuthGate({ selectedItemCount }: Props) {
  return (
    <main className="auth-page auth-page-editorial aa-checkout-gate">
      <style>{`
        .aa-checkout-gate .auth-editorial-shell {
          grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr);
        }
        .aa-checkout-gate .auth-story h1 {
          font: inherit;
          color: white;
          font-size: clamp(32px, 3vw, 44px);
          font-weight: 750;
          line-height: 1.14;
          letter-spacing: -.035em;
          text-wrap: balance;
        }
        .aa-checkout-gate .auth-story p { margin-top: 16px; }
        .aa-checkout-gate .auth-story li { align-items: center; color: #dcebe5; }
        .aa-checkout-gate .auth-story li[aria-current] { color: #fff; font-weight: 750; }
        .aa-checkout-gate .auth-story li[aria-current] span { opacity: 1; }
        .aa-checkout-gate .auth-story li[aria-current]::after {
          content: ''; margin-left: auto; width: 7px; height: 7px;
          border-radius: 50%; background: #b7e4ca;
        }
        .aa-checkout-gate .auth-story-back { color: #fff; }
        .aa-checkout-gate .auth-editorial-form { grid-template-columns: minmax(0, 1fr); }
        .aa-checkout-gate .auth-editorial-form h2 { line-height: 1.08; text-wrap: balance; }
        .aa-checkout-gate .auth-editorial-form header p { line-height: 1.65; }
        .aa-checkout-gate .gate-choice {
          text-align: center; text-decoration: none; padding: 15px 16px;
          border: 1px solid var(--auth-ink); color: var(--auth-ink);
          font-size: 14px; font-weight: 750; line-height: 1.45;
        }
        .aa-checkout-gate .gate-primary { background: var(--auth-ink); color: #fff; }
        .aa-checkout-gate .gate-choice:hover { background: var(--auth-green); border-color: var(--auth-green); color: white; }
        .aa-checkout-gate a:focus-visible { outline: 3px solid #248365; outline-offset: 4px; }
        .aa-checkout-gate .auth-story-back:focus-visible { outline-color: white; }
        .aa-checkout-gate .gate-divider {
          display: flex; align-items: center; gap: 12px; color: var(--auth-muted); font-size: 12px;
        }
        .aa-checkout-gate .gate-divider::before, .aa-checkout-gate .gate-divider::after {
          content: ''; height: 1px; flex: 1; background: var(--auth-line);
        }
        @media (max-width: 850px) {
          .aa-checkout-gate .auth-editorial-shell { grid-template-columns: minmax(0, 1fr); min-height: 0; }
          .aa-checkout-gate .auth-story { min-height: 0; gap: 18px; padding-block: 26px; }
          .aa-checkout-gate .auth-story h1 { font-size: 30px; }
          .aa-checkout-gate .auth-story p { margin-top: 8px; }
          .aa-checkout-gate .auth-story ul { display: none; }
          .aa-checkout-gate .auth-card.auth-editorial-form { padding-block: 32px; gap: 14px; }
          .aa-checkout-gate .auth-editorial-form header { padding-bottom: 16px; margin-bottom: 2px; }
          .aa-checkout-gate .auth-editorial-form h2 { font-size: 36px; }
        }
      `}</style>
      <section className="auth-editorial-shell">
        <aside className="auth-story">
          <div>
            <span className="eyebrow">Giỏ hàng của bạn</span>
            <h1>{selectedItemCount > 0 ? 'Sẵn sàng đặt hàng' : 'Chưa có sản phẩm nào được chọn'}</h1>
            <p aria-live="polite">
              {selectedItemCount > 0
                ? <>Bạn đã chọn <strong>{selectedItemCount} sản phẩm</strong>.</>
                : 'Quay lại giỏ hàng để chọn sản phẩm cần thanh toán.'}
            </p>
          </div>
          <ul aria-label="Các bước đặt hàng">
            <li><span>01</span>Giỏ hàng</li>
            <li aria-current="step"><span>02</span>Xác nhận tài khoản</li>
            <li><span>03</span>Giao hàng và thanh toán</li>
          </ul>
          <a className="auth-story-back" href="#/cart">← Quay lại giỏ hàng</a>
        </aside>
        <div className="auth-card auth-editorial-form">
          <header>
            <span className="eyebrow">Xác nhận tài khoản</span>
            <h2>Tiếp tục mua hàng</h2>
            <p>Đăng nhập hoặc tạo tài khoản để nhập địa chỉ giao hàng và chọn cách thanh toán.</p>
          </header>
          <a className="gate-choice gate-primary" href="#/checkout/login">Đăng nhập để tiếp tục</a>
          <div className="gate-divider">hoặc</div>
          <a className="gate-choice" href="#/checkout/register">Tạo tài khoản mới</a>
        </div>
      </section>
    </main>
  )
}
