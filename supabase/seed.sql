-- =============================================================================
-- ScanProduct — Seed Data (Categories)
-- =============================================================================
-- Chạy sau supabase/schema.sql trên Supabase SQL Editor.
-- Idempotent: có thể chạy lại an toàn mà không tạo trùng dữ liệu.
-- =============================================================================

INSERT INTO public.categories (name, slug, display_order)
VALUES
    ('Ốc vít & Bu-lông', 'oc-vit-bu-long', 1),
    ('Bánh răng', 'banh-rang', 2),
    ('Vòng bi & Bạc đạn', 'vong-bi-bac-dan', 3),
    ('Phụ tùng điện & Cảm biến', 'phu-tung-dien', 4),
    ('Khớp nối & Phụ kiện khác', 'khop-noi-phu-kien', 5)
ON CONFLICT (slug) DO NOTHING;

-- =============================================================================
-- HƯỚNG DẪN NÂNG QUYỀN ADMIN SAU KHI TẠO USER TRÊN SUPABASE AUTHENTICATION:
-- 1. Vào Supabase Dashboard → Authentication → Users → Add user (Email/Password).
-- 2. Trigger `on_auth_user_created` sẽ tự thêm dòng tương ứng vào `public.users`.
-- 3. Chạy câu lệnh dưới đây để cấp quyền admin cho tài khoản chủ cửa hàng:
--
-- UPDATE public.users
-- SET role = 'admin'
-- WHERE email = 'admin@example.com';
-- =============================================================================
