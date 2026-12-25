# Hướng dẫn nạp Migration SQL & RLS lên Supabase Free

> Không bật billing / không gắn thẻ thanh toán. Chỉ dùng **Supabase Free** (500 MB DB, tạm dừng sau 7 ngày không hoạt động).

## Bước 1: Tạo project & tắt đăng ký tự do
1. Tạo 1 project mới trên [Supabase Dashboard](https://supabase.com/dashboard) (chọn vùng gần Việt Nam như `ap-southeast-1` Singapore).
2. Vào **Authentication → Providers → Email** và **tắt** `Allow new users to sign up` (chỉ admin mời 10 tài khoản nội bộ).

## Bước 2: Chạy 2 tệp migration theo thứ tự
Mở **SQL Editor** và chạy lần lượt:
1. `migrations/0001_initial_schema.sql` — Tạo 19 bảng chuẩn, hàm tìm kiếm tiếng Việt không dấu `vn_unaccent_normalize`, ràng buộc chống trùng & bảo toàn lịch sử.
2. `migrations/0002_rls_policies.sql` — Bật RLS cho toàn bộ 19 bảng, khóa truy cập `anon` (T01), cô lập `bookmarks`/`subscriptions`/`notifications` theo `auth.uid()` (T02), chặn `staff` công bố (T03), chặn bản nháp chưa duyệt (T10).

## Bước 3: Mời tài khoản thử nghiệm (10 tài khoản, 3 vai trò)
1. Vào **Authentication → Users → Invite user** để mời người dùng.
2. Cập nhật vai trò (`admin`, `reviewer`, `staff`) trong bảng `public.profiles`.
3. Kiểm tra bằng tài khoản `staff` cố gọi `publish_document_version(...)` → phải bị từ chối với lỗi `FORBIDDEN`.

## Lưu ý bảo mật
- Chỉ dùng `anon` key ở frontend.
- `service_role` key chỉ được đặt trong Cloudflare Workers Secrets, tuyệt đối không commit vào Git.
- Không lưu hồ sơ mật hay prompt riêng tư trong Supabase.
