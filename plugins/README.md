# Plugin cho raea

Thư mục này thêm tính năng cho raea mà không sửa file nào của raea. `serve.ts` đứng trước trang của raea: mọi thứ được chuyển nguyên cho raea, chỉ thêm một dòng vào trang chủ để các plugin có mục trong menu.

    node plugins/serve.ts THƯ-MỤC-WORKSPACE

Rồi mở <http://localhost:4300>. Lệnh này tự mở raea nếu raea chưa chạy. Vào thẳng cổng của raea (4100) thì vẫn là raea gốc, không có plugin. Cần Node 24 trở lên, và chạy `bun install` một lần trong repo.

## Nhân vật (Meshy)

Mục **Nhân vật** trong menu: tả bằng lời hoặc tải hình lên, sửa hình cho ưng, dựng 3D, chọn cử động, rồi tải `.glb` về hoặc đưa vào space.

**Kết nối.** Một trong hai cách:

- Ghi `MESHY_API_KEY=msy_...` (hoặc `MESHY_API=...`) vào `.env` ở gốc repo. Repo này công khai và `.env` không nằm trong `.gitignore` của raea, nên thêm `/.env` vào `.git/info/exclude` trước.
- Bấm **Kết nối Meshy** và đồng ý trên trang của Meshy.

**Credit.** Nút nào tốn credit thì ghi số credit ngay trên nút, theo giá Meshy đang tính cho tài khoản. Mất mạng, tắt máy hay hết phiên giữa chừng thì lần sau làm tiếp việc đã trả tiền, không trả lại lần nữa.

**Khớp xương.** Bước này gắn xương cho nhân vật mà chưa cần chọn cử động nào, kèm sẵn đi và chạy. Bấm **Xem xương** để thấy các khớp. Phim xoay được từng khớp bằng code; cử động trong thư viện thì mua thêm lúc nào cũng được.

**Đưa vào space.** File được chép vào `SPACE/characters/`, kèm `characters.md` ghi tên các clip, và một skill `nhan-vat-3d` cho agent của workspace. Dựng lại nhân vật thì space vẫn giữ bản cũ cho tới khi bấm **Cập nhật**.

**Phim tự xin cử động.** Agent của raea không ra mạng được, nên khi kịch bản cần động tác mà nhân vật chưa có, nó hỏi bằng `raea ask` rồi dừng. Câu hỏi hiện ở mục **Nhân vật**, ghi rõ từng cử động dùng cho câu nào và tốn bao nhiêu. Bấm **Tạo cho phim** thì plugin làm cử động, đưa vào space, trả lời raea, và raea dựng tiếp. Muốn khỏi hỏi thì đặt hạn mức credit mỗi tháng ở bước **Cử động** (mặc định 0, luôn hỏi). Cử động mới được ghép vào nhân vật đang có, nên chỉ trả tiền cho cái mới.

**Dữ liệu nằm ở đâu.** Nhân vật: `~/.local/share/raea-meshy/`. Phiên đăng nhập: `~/.config/raea-meshy/`, ngoài chỗ agent của raea đọc được. Nhân vật đã xóa nằm trong `.trash` của thư mục nhân vật.

## Khi raea có bản mới

Gộp bản mới vào nhánh này rồi chạy test. Bài `what's known of raea is still so` cho biết raea có đổi chỗ nào mà plugin đang dựa vào không.

    node --test plugins/

## Thử mà không tốn credit

    node plugins/meshy/tests/mock.mjs 4555 MODEL.glb
    MESHY_API_KEY= MESHY_MCP_URL=http://127.0.0.1:4555/mcp node plugins/serve.ts THƯ-MỤC-WORKSPACE

## Thêm plugin

Một thư mục cạnh `meshy/`, xuất ra một `Plugin` (xem `serve.ts`), rồi thêm vào `PLUGINS`. Những gì cần biết về file của raea nằm hết ở `raea.ts`.
