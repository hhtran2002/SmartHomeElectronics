Hai phần **Đánh giá AI** và **Hệ thống Khuyến nghị** hiện tại đã **ổn và khớp đề cương**, đặc biệt là **dám mở code ra cho hội đồng xem trực tiếp** vì không còn đoạn hardcode/fallback điểm ảo nào nữa, toàn bộ đều chạy thật trên SQL Server + Qdrant + Gemini.

Tuy nhiên, **bạn RẤT NÊN ôn kỹ 2 phần này**, vì đây là phần "ăn điểm" và hội đồng tốt nghiệp rất hay hỏi xoáy vào công thức và số liệu thực nghiệm. Dưới đây là đúng các câu hỏi xoáy dễ gặp nhất khi mở code + cách trả lời chuẩn theo đúng code của bạn:

---

### 1. Bộ câu hỏi xoáy về Hệ thống Khuyến nghị ([recommendationService.ts](file:///d:/11-Ecommer/SmartHomeElectronics/apps/api/src/services/recommendationService.ts))

**Hỏi 1: Em dùng thuật toán khuyến nghị gì? Khác gì giữa 3 chỗ hiển thị?**
- **Trả lời đúng code:** Em triển khai **3 mức khuyến nghị** phù hợp từng ngữ cảnh mua sắm:
  1. **Trang chi tiết sản phẩm (`getSimilarProducts`):** **Content-Based Filtering** — lấy vector embedding 768 chiều (`gemini-embedding-2`) của sản phẩm trên Qdrant, tìm láng giềng gần nhất theo **Cosine Similarity**, ưu tiên cùng danh mục (`categorySlug`), nếu thiếu mới fallback sang độ gần về giá trong SQL.
  2. **Trang chủ (`getPersonalizedRecommendations`):** **Hybrid Recommendation** — thu thập các sản phẩm khách từng mua (`SalesOrder`), đang bỏ giỏ (`CartItem`), hoặc đánh giá ≥ 4★ (`Review`), sau đó kết hợp:
     - **Content-Based (trọng số `0.6`):** `qdrant.recommend` dạng multi-positive.
     - **Collaborative Filtering (trọng số `0.4`):** lọc cộng tác đồng mua (tìm những khách hàng khác đã mua chung sản phẩm đó và xếp hạng các sản phẩm còn lại họ đã mua).
     - **Cold-Start Fallback:** với khách chưa đăng nhập / chưa có lịch sử, hệ thống tự chuyển sang gợi ý sản phẩm bán chạy + điểm đánh giá cao + còn tồn kho.
  3. **Trang giỏ hàng (`getCartRecommendations`):** **Co-Purchase + Complementary Cross-Category** — ưu tiên sản phẩm hay được mua chung trong cùng đơn hàng, sau đó bổ sung sản phẩm bổ trợ **khác danh mục** từ Qdrant (ví dụ mua Tivi thì gợi ý thêm máy lọc không khí / robot hút bụi).

**Hỏi 2 (câu xoáy): Tại sao trọng số Hybrid lại là `0.6` Content-Based và `0.4` Collaborative Filtering?**
- **Trả lời:** Với quy mô đồ án và hệ thống thương mại điện tử mới vận hành, ma trận tương tác người dùng–sản phẩm còn thưa (**data sparsity**). Nếu đặt trọng số CF quá cao thì kết quả dễ nhiễu hoặc rỗng. Đặt `0.6` cho Content-Based giúp tận dụng tốt bộ thông số kỹ thuật điện gia dụng (công suất, dung tích, Inverter...), còn `0.4` cho CF giúp bổ sung hành vi mua thực tế khi lượng đơn tăng dần.

**Hỏi 3 (câu xoáy): Sao phần Benchmark mới đánh giá `getSimilarProducts` mà chưa đánh giá `getPersonalizedRecommendations`?**
- **Trả lời thẳng thắn (rất ghi điểm):** `getSimilarProducts` đánh giá offline được vì có tập Ground-Truth cố định theo từng sản phẩm trên 47 mặt hàng. Còn `getPersonalizedRecommendations` phụ thuộc chuỗi hành vi cá nhân của nhiều người dùng; trong phạm vi đồ án chưa có tập log tương tác thực quy mô lớn, nên hướng phát triển sẽ đánh giá online bằng **CTR / Conversion Rate** hoặc chia tập đơn hàng theo thời gian (**Leave-Last-Out**).

---

### 2. Bộ câu hỏi xoáy về Đánh giá AI ([aiEvaluationService.ts](file:///d:/11-Ecommer/SmartHomeElectronics/apps/api/src/services/aiEvaluationService.ts))

Bạn nhớ các con số thực vừa chạy được:
- **Text Search (`K=3`, 10 mẫu):** `Precision@3 = 70.0%`, `Recall@3 = 95.0%`, `MRR = 1.000`
- **Image Search (`K=3`, 6 mẫu):** `Precision@3 = 88.9%`, `Recall@3 = 47.2%`, `MRR = 1.000`
- **Recommendation (`K=4`, 6 mẫu):** `Precision@4 = 95.8%`, `Recall@4 = 83.3%`, `Hit Rate@4 = 100%`, `NDCG@4 = 0.972`

**Hỏi 4 (câu bẫy cực hay gặp): Tại sao `Text MRR = 1.000` và `Recall@3 = 95%`, mà `Precision@3` chỉ có `70%`? Hệ thống tìm sai à?**
- **Trả lời bằng công thức toán:** Không phải sai, mà do **giới hạn trần của công thức `Precision@K` khi số sản phẩm đúng nhỏ hơn `K=3`**:
  - `MRR = 1.000` chứng tỏ **10/10 truy vấn đều trả đúng sản phẩm kỳ vọng ở ngay vị trí #1**.
  - Ví dụ case `T05` (*"Máy sấy thông hơi 7kg Toshiba"*) và `T09` (*"Máy giặt Toshiba Inverter cửa trên 12kg"*), toàn bộ cửa hàng chỉ có **đúng 1 sản phẩm** thỏa mãn. Dù AI đưa đúng sản phẩm đó lên vị trí #1 (`Recall = 100%`, `RR = 1.0`), `Precision@3 = 1/3 = 33.3%` là mức tối đa có thể đạt được về mặt toán học! Tương tự các case chỉ có 2 sản phẩm đúng thì tối đa `P@3 = 66.7%`.

**Hỏi 5 (câu bẫy tương tự): Tại sao `Image Recall@3` chỉ đạt `47.2%` dù `Precision@3 = 88.9%`?**
- **Trả lời:** Vì `K = 3`, trong khi mỗi nhóm thiết bị trong Ground-Truth có **5 đến 6 sản phẩm** (ví dụ 6 Tivi, 6 Tủ lạnh). Lấy Top-3 từ tập 6 sản phẩm đúng thì trần tối đa của Recall@3 chỉ là `3/6 = 50%` (hoặc `3/5 = 60%`). Việc đạt `47.2%` gần sát mức trần lý thuyết, kèm `Precision@3 = 88.9%` và `MRR = 1.000` là kết quả rất tốt.

**Hỏi 6 (câu xoáy vào code Image Eval): Lấy ảnh trong DB để test Image Search có bị "lộ đề" (tự khớp chính nó = 100%) không? Và sao loại ảnh đó rồi mà `I01` vẫn trả về Product `#21`?**
- **Trả lời chuẩn theo code [imageSearchService.ts](file:///d:/11-Ecommer/SmartHomeElectronics/apps/api/src/services/imageSearchService.ts#L876-L923):**
  - Em dùng phương pháp **Leave-One-Out**: khi query bằng `queryImageId`, em đặt bộ lọc `must_not: [{ has_id: [queryImageId] }]` trong Qdrant để **cấm trả về chính bức ảnh truy vấn**.
  - Lý do `I01` (Product `#21`) vẫn trả về `#21` ở vị trí #1 là vì trong DB có **102 ảnh cho 47 sản phẩm** (trung bình >2 góc chụp/sản phẩm); khi loại ảnh chính, vector 768 chiều vẫn nhận ra **ảnh ở góc chụp khác của chính sản phẩm `#21`** cùng với các mẫu Tivi `#22, #23`!
  - Đồng thời nhấn mạnh: với ảnh người dùng tự chụp ngoài thực tế (mờ, ngược sáng, khác góc), luồng thật `searchCatalogByImage` có thêm **2 lớp bảo vệ** là bước Vision LLM quan sát độc lập + cơ chế hỏi làm rõ (`need_clarification`), không khẳng định bừa model nếu không đọc được tem/logo.

**Hỏi 7: Em dùng công thức gì để gộp kết quả Tìm kiếm cấu trúc và Vector Search?**
- **Trả lời đúng code [aiQueryService.ts](file:///d:/11-Ecommer/SmartHomeElectronics/apps/api/src/services/aiQueryService.ts#L314-L343):** Em dùng **Reciprocal Rank Fusion (RRF)** với hằng số làm mượt $k = 60$:
  $$\text{Score}(d) = \frac{1}{60 + \text{rank}_{\text{SQL}}(d)} + \frac{1}{60 + \text{rank}_{\text{Vector}}(d)} + \text{bonus}_{\text{attr}}$$
  Cách này không bị lệch thang điểm giữa điểm SQL và điểm Cosine Similarity, giúp sản phẩm vừa khớp thuộc tính cứng vừa khớp ngữ nghĩa luôn được đẩy lên đầu.

---

### 3. Những dòng code bạn nên nhớ vị trí để mở nhanh khi hội đồng hỏi
1. **Công thức 5 chỉ số (`Precision@K`, `Recall@K`, `MRR`, `Hit Rate@K`, `NDCG@K`):** [aiEvaluationService.ts](file:///d:/11-Ecommer/SmartHomeElectronics/apps/api/src/services/aiEvaluationService.ts#L81-L133)
2. **Đánh giá Image Vector Leave-One-Out:** [imageSearchService.ts](file:///d:/11-Ecommer/SmartHomeElectronics/apps/api/src/services/imageSearchService.ts#L876-L923)
3. **Hybrid Search (LLM parse + lọc thuộc tính SQL + RRF):** [aiQueryService.ts](file:///d:/11-Ecommer/SmartHomeElectronics/apps/api/src/services/aiQueryService.ts#L228-L398)
4. **3 tầng Khuyến nghị (Item-to-Item / Hybrid Personalized / Cart Co-Purchase):** [recommendationService.ts](file:///d:/11-Ecommer/SmartHomeElectronics/apps/api/src/services/recommendationService.ts#L168-L492)

Nắm chắc 7 câu hỏi trên + nhớ vị trí 4 file này là bạn hoàn toàn tự tin trả lời kể cả khi hội đồng yêu cầu mở code giải thích trực tiếp.