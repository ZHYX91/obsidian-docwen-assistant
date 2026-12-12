# DocWen Assistant

[English](../../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja-JP.md) · [한국어](README.ko-KR.md) · [Deutsch](README.de-DE.md) · [Français](README.fr-FR.md) · [Español](README.es-ES.md) · [Português (Brasil)](README.pt-BR.md) · [Русский](README.ru-RU.md) · [Tiếng Việt](README.vi-VN.md) · [العربية](README.ar.md)

DocWen Assistant kết nối Obsidian với bản [DocWen](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.vi-VN.md) cục bộ. Yêu cầu Windows hoặc Linux, Obsidian 1.12.7 trở lên và một bản DocWen từ 0.23.0 (Windows) / 0.17.0 (Linux) trở lên ổn định.

> **Bắt buộc có DocWen.** Cài bản tương thích từ [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97), hoặc giải nén hoàn toàn bản ZIP portable trong [DocWen Releases](https://github.com/ZHYX91/docwen/releases).

## Yêu cầu và khả năng tương thích

Dùng Obsidian Desktop 1.12.7 trở lên trên Windows hoặc Linux. Trên Linux, mọi thao tác xuất đều cần kiến trúc x64 và hệ thống tệp cho phép tạo kết quả an toàn, kể cả khi chỉ xuất một tệp Word hay Excel.

Trên Windows, bản Store được nhận diện qua bí danh `docwen.exe`. Khi chọn thủ công, hãy chọn thư mục đã giải nén hoặc tệp thực thi (`DocWen.exe` / `DocWenCLI.exe` trên Windows, `DocWen` / `DocWenCLI` trên Linux). Nếu bước kiểm tra kết nối yêu cầu cập nhật, hãy cập nhật DocWen rồi thử lại. Bạn vẫn có thể mở riêng ứng dụng DocWen.

**Xuất Markdown sang Word cần Machine 2.1.** Ngay cả khi kiểm tra kết nối thành công, bạn vẫn có thể cần cập nhật DocWen. Khi có thông báo, hãy cập nhật rồi thử lại.

## Cài đặt

### Cài DocWen và plugin

1. Trên Windows, cài DocWen 0.23.0 trở lên tương thích từ [Microsoft Store](https://apps.microsoft.com/detail/9NR2211SJH97), hoặc giải nén gói Windows từ [DocWen Releases](https://github.com/ZHYX91/docwen/releases). Trên Linux x64, giải nén hoàn toàn gói Linux từ cùng trang.
2. Trong cài đặt Obsidian, mở **Phần mở rộng của bên thứ ba → Duyệt**, tìm DocWen Assistant rồi chọn **Cài đặt**. Nếu cài thủ công, tải `docwen-assistant-x.y.z.zip` từ [trang phát hành plugin](https://github.com/ZHYX91/obsidian-docwen-assistant/releases) rồi sao chép `main.js`, `manifest.json` và `styles.css` vào `<Vault>/.obsidian/plugins/docwen-assistant/`.
3. Sau khi cài thủ công, khởi động lại Obsidian. Bật DocWen Assistant trong **Phần mở rộng của bên thứ ba**.
4. Bản Windows từ Store có thể được nhận diện tự động. Với Windows portable hoặc Linux, mở **Cài đặt → DocWen Assistant → Chung**, chọn **Chọn nơi cài đặt thủ công** rồi chọn thư mục đã giải nén hoặc tệp thực thi.

**Xuất ghi chú đầu tiên sang Word.** Mở một ghi chú Markdown và thanh bên của trợ lý. Chọn **Xuất sang Word**, chọn thư mục lưu rồi xác nhận xuất. Mở tệp DOCX trong thư mục đó. Ghi chú gốc được giữ nguyên.

### Giữ thiết lập khi cập nhật

Khi cập nhật thủ công, chỉ thay `main.js`, `manifest.json` và `styles.css`. Giữ `data.json` để giữ thiết lập; chỉ xóa khi muốn đặt lại. Giữ tên thư mục là `docwen-assistant`.

Khi khởi động, Assistant giữ nguyên cài đặt. Trước khi lưu thay đổi đối với cài đặt cũ lần đầu, Assistant kiểm tra bản sao khôi phục cho kho hiện tại trên thiết bị này. Nếu không lưu được, hãy giữ nguyên tệp hiện tại và làm theo [hướng dẫn khôi phục](../architecture.md#settings-upgrades-and-recovery).

## Tính năng

Plugin mở tệp trong DocWen, xuất Word/Excel/Markdown vào thư mục đích đã chọn, thêm hoặc xóa số thứ tự tiêu đề Markdown, soát lỗi Markdown và chạy lệnh **Kiểm tra kết nối DocWen**.

## Cách sử dụng

**Lệnh khả dụng phụ thuộc vào tệp đang mở.** Chức năng chuyển đổi chỉ xuất hiện nếu DocWen được kết nối hỗ trợ thao tác đó cho nội dung tệp. Xuất lưu kết quả riêng; soát lỗi không sửa ghi chú. **Thêm hoặc xóa số thứ tự tiêu đề sẽ sửa Markdown.** Trước khi ghi, plugin kiểm tra nội dung trình soạn thảo (kể cả thay đổi chưa lưu) hoặc tệp đã lưu; nếu có nhiều trình soạn thảo cùng đường dẫn mà không xác định được nguồn, thao tác dừng lại.

Bấm biểu tượng hoặc chạy **Mở thanh bên DocWen Assistant** để mở hoặc đưa tiêu điểm đến thanh bên. Bạn vẫn mở được thanh bên khi chưa mở tệp hoặc chưa cấu hình DocWen.

Thanh bên đặt thao tác ở trên và hiệu đính ở dưới trên cùng một trang:

- **Thao tác** cung cấp các định dạng xuất mà tệp và DocWen hỗ trợ, cùng với **Mở DocWen** và **Mở bằng DocWen**. Nút được xếp thành hai cột khi đủ chỗ và một cột khi thanh bên hẹp. Khi không có tệp cục bộ, thao tác với tệp bị vô hiệu hóa nhưng vẫn mở được DocWen.
- **Hiệu đính** theo ghi chú Markdown hiện tại. Chọn **Hiệu đính** hoặc **Hiệu đính lại** để chạy kiểm tra; trong khi chạy, cùng vị trí đó cho phép hủy. Nút sắp xếp nằm bên cạnh. Các loại tệp khác không thể hiệu đính.

Chuyển ghi chú chỉ cập nhật phần hiển thị, không tự bắt đầu kiểm tra mới. Kết quả trước đó chỉ được dùng lại khi nội dung hiện tại, gồm cả chỉnh sửa chưa lưu, và các thiết lập hiệu đính đã biết vẫn khớp. Nếu không, thanh bên thông báo chưa kiểm tra hoặc cần hiệu đính lại. Kết quả đến muộn của ghi chú khác không thay thế phần hiển thị hiện tại.

Kết quả gần đây nằm trong bộ nhớ đệm RAM có giới hạn dành riêng cho kho này. Đóng rồi mở lại thanh bên có thể khôi phục chúng; tải lại plugin hoặc khởi động lại Obsidian sẽ xóa chúng. Chúng không được ghi vào ghi chú hay `data.json`. Đóng thanh bên sẽ hủy tác vụ hiệu đính đang chạy ở đó. Nếu sửa từ điển hoặc cấu hình DocWen bên ngoài Assistant, hãy chọn **Hiệu đính lại**; không phải lúc nào cũng tự phát hiện được các thay đổi đó.

Nhấp chuột phải vào tệp rồi mở **DocWen** để xem các thao tác xuất, soát lỗi và đánh số tiêu đề có thể dùng cho tệp đó. Trong bảng lệnh, chọn **Kiểm tra kết nối DocWen**. Bạn cũng có thể mở DocWen từ đây mà không mở tệp.

Chọn mẫu hoặc thiết lập chuyển đổi nếu được cung cấp, rồi chọn thư mục đầu ra. Kiểm tra tệp nguồn, định dạng, nơi lưu và các tùy chọn trước khi bấm **Xuất**. Cửa sổ dùng thiết lập đã lấy cho tác vụ này; hủy sẽ không bắt đầu chuyển đổi. Một DOCX hoặc XLSX được lưu trực tiếp vào thư mục đã chọn khi DocWen trả về một tệp. Markdown và các đầu ra theo nhóm giữ thư mục riêng chứa ảnh và tệp đính kèm. Sau khi hoàn tất, chọn **Mở thư mục kết quả** trong thông báo. Thao tác này mở thư mục chứa đầu ra. Tệp và thư mục có sẵn không bị ghi đè.

Trong trình quản lý tệp, chọn nhiều ghi chú Markdown, nhấp chuột phải và chọn **Gộp các ghi chú đã chọn thành một tài liệu Word**. Chọn mẫu và thư mục lưu. Khi xuất một hay nhiều ghi chú, DocWen phân tích nội dung trước để xác định hình ảnh và liên kết mà mẫu cần. Assistant kiểm tra các tham chiếu này. Hãy xem lại thứ tự ghi chú, số lượng hình ảnh bên ngoài và cảnh báo. Sau khi bạn xác nhận, DocWen tạo một tệp DOCX duy nhất.

Obsidian xác định thứ tự. Để thay đổi, hãy hủy và chọn lại các ghi chú. Chỉ ghi chú đầu tiên cung cấp dữ liệu cho các trường trong mẫu. Hãy xuất riêng từng ghi chú để giữ lại các trường của mỗi ghi chú.

## Ảnh chụp màn hình

Ví dụ giao diện trên máy tính. Ví dụ soát lỗi dùng ghi chú thử nghiệm.

### Thanh bên soát lỗi

Xem vấn đề theo dòng hoặc quy tắc và quay lại đúng vùng nguồn mà không ghi lại ghi chú.

![Thanh bên soát lỗi DocWen](../assets/docwen-assistant-proofread-en.png)

### Cài đặt hiệu đính

Chọn các mục kiểm tra trong thẻ **Hiệu đính** được minh họa ở đây. Việc chọn bản cài đặt DocWen và kiểm tra kết nối nằm trong thẻ **Chung** riêng biệt.

![Cài đặt hiệu đính](../assets/docwen-assistant-settings-en.png)

### Xuất tệp

Chọn định dạng đầu ra, kiểm tra tùy chọn và chọn nơi lưu kết quả.

![Xuất theo khả năng của DocWen Assistant](../assets/docwen-assistant-export-en.png)

## Cài đặt plugin

Trước khi xuất Word, bật **phần mở rộng đầu vào** cần thiết tại **DocWen → Cài đặt → Phân tích Markdown**. Chúng mặc định tắt khi cài mới; cấu hình đầu vào Obsidian bật nhóm phần mở rộng liên quan.

| Nội dung hoặc tác vụ | Thiết lập DocWen |
| --- | --- |
| Ô gộp Structural Tables | Phần mở rộng đầu vào Structural Tables |
| Chú thích và tham chiếu Number Suite | Phần mở rộng đầu vào chú thích và tham chiếu |
| Tiêu đề H7–H9 / chú thích cuối có kiểu | Phần mở rộng đầu vào tương ứng |
| Word về Markdown mở rộng | **Cài đặt → Tạo Markdown**: Phần mở rộng đầu ra tương ứng |

Xuất Word đọc cú pháp Number Suite ngay cả khi không cài plugin này. Số trong kết quả theo tùy chọn DocWen, không theo số chỉ hiển thị của Number Suite. Lệnh thêm hoặc xóa số thứ tự tiêu đề riêng sẽ sửa ghi chú nguồn; xuất tệp thì không.

Cài đặt được chia thành bốn thẻ: Chung, Xuất sang Markdown, Xuất sang Word và Hiệu đính. Mỗi thẻ có hướng dẫn cho các tùy chọn liên quan. Ngôn ngữ mặc định theo Obsidian và có thể đổi trong phần Chung. Bạn có thể dùng phím mũi tên hoặc Home/End để chuyển thẻ.

Ngôn ngữ giao diện chỉ thay đổi văn bản và bố cục của Assistant. Ngôn ngữ chuyển đổi, mẫu và OCR được điều khiển bằng tùy chọn tác vụ và cài đặt DocWen.

Nếu thiếu một định dạng sau khi cập nhật DocWen, hãy chạy **Kiểm tra kết nối DocWen** trong bảng lệnh. Trong vùng **Thao tác** của thanh bên, chọn **Làm mới các định dạng xuất khả dụng** để tải lại các định dạng có thể dùng với tệp hiện tại.

## Giới hạn

- Khi xuất Markdown sang Word, hãy dùng ảnh PNG, JPEG, GIF, BMP hoặc WebP. Ảnh SVG hoặc ICO nhúng trong ghi chú sẽ làm dừng quá trình xuất. Tổng dung lượng ảnh tối đa là 6 MB (6.000.000 byte). Một ảnh dùng nhiều lần chỉ được tính một lần.
- Nếu tệp thay đổi trong lúc xử lý, hãy kiểm tra tệp hiện tại trước khi bắt đầu lại. Nếu thông báo cho biết chưa thể xác nhận kết quả ghi, hãy mở thư mục đầu ra đã chọn để xem tệp đã được tạo hay chưa trước khi thử lại.

Chuyển sang Word rồi chuyển lại không thay thế bản sao lưu Markdown gốc. Nội dung hiển thị được hỗ trợ có thể chuyển lại, nhưng cú pháp chưa hỗ trợ, ghi chú nhúng và một số chi tiết bố cục có thể không được giữ. Hãy giữ ghi chú gốc và kiểm tra tài liệu sau khi chuyển lại.

## Quyền riêng tư và bảo mật

Tài liệu ở lại trên máy tính của bạn. Khi xuất, hiệu đính hoặc đánh số tiêu đề, plugin gửi bản sao tạm của tệp đã chọn cho DocWen trên cùng máy. Nếu ghi chú chỉ mở trong một trình soạn thảo, bản sao cũng chứa các thay đổi chưa lưu. Chỉ ảnh được ghi chú tham chiếu rõ ràng mới được đưa vào; plugin không tìm tệp không liên quan trong toàn bộ Vault hay tải tài liệu lên mạng.

Để xác định các định dạng xuất có sẵn, plugin kiểm tra bản sao tạm của tệp đã lưu. Khi bạn chọn **Mở bằng DocWen**, plugin chuyển đường dẫn cục bộ của tệp gốc cho ứng dụng DocWen dành cho máy tính.

Xuất ghi kết quả vào thư mục bạn chọn; soát lỗi không sửa ghi chú. Số thứ tự tiêu đề chỉ được ghi khi ghi chú gốc vẫn ở cùng đường dẫn và nội dung chưa thay đổi. Nếu đổi tên hoặc thay tệp trong lúc xử lý, hãy chạy lại trên ghi chú hiện tại. Đường dẫn cài đặt Store không được lưu trong thiết lập plugin. Xem [đặc tả tích hợp](../cli-integration.md) để biết chi tiết kỹ thuật.

## Dùng cùng các plugin khác

<details>
<summary>Thao tác nào của các tiện ích này làm thay đổi ghi chú?</summary>

| Dự án và hướng dẫn | Hiển thị, sửa nguồn và đầu ra |
| --- | --- |
| [DocWen (Core)](https://github.com/ZHYX91/docwen/blob/main/docs/i18n/README.vi-VN.md) | Tạo các tệp đã chuyển đổi. Phần mở rộng đầu vào diễn giải cú pháp nguồn; cài đặt xuất quyết định đầu ra và cách đánh số. |
| [DocWen Assistant](../product-requirements.md) | Xuất lưu kết quả riêng; soát lỗi chỉ đọc. Các thao tác đánh số tiêu đề được chọn rõ ràng sẽ sửa Markdown nguồn. |
| [Chrono Notes](https://github.com/ZHYX91/obsidian-chrono-notes/blob/main/docs/i18n/README.vi-VN.md) | Lịch và danh sách tác vụ đọc chỉ mục. Đổi trạng thái hoàn thành hoặc ngày của tác vụ sẽ cập nhật Markdown nguồn; thao tác tạo sẽ thêm ghi chú. |
| [Property Order](https://github.com/ZHYX91/obsidian-property-order/blob/main/docs/i18n/README.vi-VN.md) | Cài đặt gợi ý thay đổi menu. Sắp xếp hoặc di chuyển giá trị sửa các danh sách YAML liên quan và có thể chuyển giá trị không phải văn bản thành chuỗi. |
| [Link Integrity](https://github.com/ZHYX91/obsidian-link-integrity/blob/main/docs/i18n/README.vi.md) | Quy tắc lọc kết quả phân tích hoặc quyết định những kết nối đồ thị được tính. Chúng không viết lại liên kết trong ghi chú. |
| [Folder Nodes](https://github.com/ZHYX91/obsidian-folder-nodes/blob/main/docs/i18n/README.vi.md) | Các chế độ xem hiển thị cấu trúc nút. Tạo, di chuyển, đổi tên, gộp và xóa sẽ thay đổi ghi chú, thư mục hoặc thuộc tính cấu trúc. |
| [Number Suite](https://github.com/ZHYX91/obsidian-number-suite/blob/main/docs/i18n/README.vi.md) | Số ảo thay đổi cách hiển thị. Cài đặt riêng cho ghi chú lưu các thuộc tính; ghi, xóa hoặc đánh số lại sẽ sửa văn bản tiêu đề. |
| [Structural Tables](https://github.com/ZHYX91/obsidian-structural-tables/blob/main/docs/i18n/README.vi.md) | Xem bảng và mẫu giao diện không sửa ghi chú. Chỉnh sửa bảng ghi vào Markdown; chuyển sang Base tạo các tệp bản ghi. |

</details>

## Phát triển

Sử dụng Node.js 24.19.0 và npm 11.17.0. Chạy `npm ci`, `npm run check` và `npm run release`. Mã nguồn nằm trong `src/`, kiểm thử trong `tests/`; các tệp tạo ra trong `dist/` và `release/` không phải mã nguồn.

Tài liệu ổn định: [Yêu cầu sản phẩm](../product-requirements.md) · [Đặc tả UX](../ux-spec.md) · [Kiến trúc](../architecture.md) · [Chiến lược kiểm thử](../testing-strategy.md)

Quản trị kho mã: [Nhật ký thay đổi](../../CHANGELOG.md) · [Hướng dẫn đóng góp](../../CONTRIBUTING.md) · [Bảo mật](../../SECURITY.md)

## Hỗ trợ

Trong Obsidian, mở **Chung → Trợ giúp**, rồi chọn **Hướng dẫn sử dụng** hoặc **Báo cáo sự cố**.

- Dùng [GitHub Issues](https://github.com/ZHYX91/obsidian-docwen-assistant/issues/new/choose) để đặt câu hỏi, báo lỗi và gửi đề xuất.
- Với chuyển đổi, OCR, soát lỗi hoặc hành vi CLI ngoài Obsidian, hãy dùng [DocWen Core Issues](https://github.com/ZHYX91/docwen/issues).
- Chỉ báo cáo lỗ hổng và vấn đề bảo mật nhạy cảm qua [biểu mẫu riêng tư của GitHub](https://github.com/ZHYX91/obsidian-docwen-assistant/security/advisories/new).
- Chỉ chủ sở hữu kho lưu trữ và cộng tác viên được mời mới được gửi pull request.

Trước khi đăng công khai, hãy xóa nội dung tài liệu riêng tư, đường dẫn tệp và Vault, nhật ký CLI, vị trí tệp thực thi và thông tin xác thực.

## Giấy phép

MIT © ZhengYX
