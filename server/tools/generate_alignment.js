import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MATRIX_PATH = path.resolve(__dirname, '../../docs/lecture_matrix.json');
const OUTPUT_PATH = path.resolve(__dirname, '../../docs/LECTURE_ALIGNMENT.md');

const VALID_STATUSES = new Set(['exact', 'adapted', 'todo', 'not_applicable']);
const VALID_PRIORITIES = new Set(['high', 'medium', 'low']);

const STATUS_BADGE = {
  exact: 'Làm giống slide',
  adapted: 'Triển khai cách khác',
  todo: 'Chưa làm',
  not_applicable: 'Không áp dụng'
};

const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 };
const PRIORITY_LABEL = {
  high: 'Ưu tiên cao',
  medium: 'Trung bình',
  low: 'Tham khảo / mở rộng'
};

function cleanCell(text) {
  return String(text ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n+/g, ' ')
    .trim();
}

function formatPct(numerator, denominator) {
  if (!denominator) return '0.0%';
  return `${((numerator / denominator) * 100).toFixed(1)}%`;
}

function computeStats(items) {
  const counts = {
    total: items.length,
    exact: 0,
    adapted: 0,
    todo: 0,
    not_applicable: 0
  };

  for (const item of items) {
    counts[item.status] += 1;
  }

  const applied = counts.exact + counts.adapted;
  const applicable = counts.total - counts.not_applicable;

  if (counts.exact + counts.adapted + counts.todo + counts.not_applicable !== counts.total) {
    throw new Error('Arithmetic invariant failed while computing stats.');
  }

  return {
    ...counts,
    applied,
    applicable,
    pctApplicable: formatPct(applied, applicable),
    pctTotal: formatPct(applied, counts.total)
  };
}

function validateMatrix(matrix) {
  if (!matrix || !Array.isArray(matrix.chapters) || matrix.chapters.length === 0) {
    throw new Error('lecture_matrix.json must contain a non-empty chapters array.');
  }

  const seenIds = new Set();
  for (const ch of matrix.chapters) {
    if (!ch.id || !ch.title || !Array.isArray(ch.items)) {
      throw new Error(`Invalid chapter structure: ${JSON.stringify(ch)}`);
    }
    for (const item of ch.items) {
      for (const field of ['id', 'section', 'title', 'slideRef', 'status', 'implementation', 'difference', 'defenseNote']) {
        if (!item[field] || typeof item[field] !== 'string') {
          throw new Error(`Missing or invalid "${field}" in item "${item.id || 'unknown'}"`);
        }
      }
      if (seenIds.has(item.id)) {
        throw new Error(`Duplicate item id: "${item.id}"`);
      }
      seenIds.add(item.id);

      if (!VALID_STATUSES.has(item.status)) {
        throw new Error(`Invalid status "${item.status}" in item "${item.id}"`);
      }
      if (item.priority && !VALID_PRIORITIES.has(item.priority)) {
        throw new Error(`Invalid priority "${item.priority}" in item "${item.id}"`);
      }
    }
  }
}

function buildMarkdown(matrix) {
  const allItems = [];
  const ch3Items = [];
  const chapterRows = [];

  for (const ch of matrix.chapters) {
    const stats = computeStats(ch.items);
    chapterRows.push({ chapter: ch, stats });
    for (const item of ch.items) {
      const enriched = { ...item, chapterTitle: ch.title };
      allItems.push(enriched);
      if (ch.isCoreProgramming) ch3Items.push(enriched);
    }
  }

  const overallStats = computeStats(allItems);
  const ch3Stats = computeStats(ch3Items);

  const exactItems = allItems.filter((i) => i.status === 'exact');
  const adaptedItems = allItems.filter((i) => i.status === 'adapted');
  const todoItems = allItems
    .filter((i) => i.status === 'todo')
    .sort((a, b) => (PRIORITY_ORDER[a.priority || 'low'] ?? 9) - (PRIORITY_ORDER[b.priority || 'low'] ?? 9));
  const naItems = allItems.filter((i) => i.status === 'not_applicable');

  const lines = [];
  lines.push(`# Đối chiếu Dự án với Bài giảng IT4735 (${matrix.project})`);
  lines.push('');
  lines.push(`- **Học phần:** ${matrix.course}`);
  lines.push(`- **Cập nhật lần cuối:** ${matrix.updatedAt}`);
  lines.push('- **Nguồn slide đối chiếu:**');
  for (const src of matrix.sources || []) {
    lines.push(`  - \`${src}\``);
  }
  lines.push('');
  lines.push('> **Quy ước tính tỷ lệ `%` (minh bạch 2 góc nhìn):**');
  lines.push('> - **Phân loại 4 trạng thái:** `Làm giống slide` + `Triển khai cách khác` (tính là **Đã áp dụng**), `Chưa làm` (nên/có thể bổ sung), và `Không áp dụng` (nhánh thay thế hoặc ngoài phạm vi phần cứng).');
  lines.push('> - **`% Phù hợp đề tài`** = `Đã áp dụng / (Tổng mục - Không áp dụng) × 100%` — phản ánh mức độ hoàn thành đúng trên những kiến thức phục vụ trực tiếp bài toán Smart Room.');
  lines.push('> - **`% Toàn học phần`** = `Đã áp dụng / Tổng mục toàn giáo trình × 100%` — phản ánh tỷ lệ phủ tuyệt đối không loại trừ nhánh thay thế.');
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 1. Bảng tổng hợp tỷ lệ `%` độ phủ kiến thức');
  lines.push('');
  lines.push('| Phạm vi đánh giá | Tổng mục | Phù hợp đề tài | Làm giống slide | Cách khác | Đã áp dụng | Chưa làm | Không áp dụng | % Phù hợp đề tài | % Toàn học phần |');
  lines.push('| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');

  const formatSummaryRow = (label, s, bold = false) => {
    const b = (v) => (bold ? `**${v}**` : String(v));
    return `| ${b(label)} | ${s.total} | ${s.applicable} | ${s.exact} | ${s.adapted} | ${b(s.applied)} | ${s.todo} | ${s.not_applicable} | ${b(s.pctApplicable)} | ${b(s.pctTotal)} |`;
  };

  lines.push(formatSummaryRow('Tổng toàn học phần (5 chương)', overallStats, true));
  lines.push(formatSummaryRow('Trọng tâm: Chương 3 — Lập trình IoT (2026)', ch3Stats, true));
  for (const { chapter, stats } of chapterRows) {
    lines.push(formatSummaryRow(`${chapter.title} (${chapter.sourceDoc})`, stats, false));
  }
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 2. Danh mục rút gọn theo 4 nhóm');
  lines.push('');

  lines.push(`### 2.1. Làm giống slide (${exactItems.length} mục)`);
  for (const item of exactItems) {
    lines.push(`- **${item.section}** (${item.slideRef}) — ${item.title}: ${item.implementation}`);
  }
  lines.push('');

  lines.push(`### 2.2. Triển khai cách khác nhưng đúng nguyên lý (${adaptedItems.length} mục)`);
  for (const item of adaptedItems) {
    lines.push(`- **${item.section}** (${item.slideRef}) — ${item.title}: ${item.difference}`);
  }
  lines.push('');

  lines.push(`### 2.3. Chưa làm — Nên cân nhắc bổ sung (${todoItems.length} mục)`);
  for (const item of todoItems) {
    const prio = PRIORITY_LABEL[item.priority || 'low'] || 'Mở rộng';
    lines.push(`- **[${prio}] ${item.section}** (${item.slideRef}) — ${item.title}: ${item.difference}`);
  }
  lines.push('');

  lines.push(`### 2.4. Không áp dụng — Nhánh thay thế hoặc ngoài phạm vi (${naItems.length} mục)`);
  for (const item of naItems) {
    lines.push(`- **${item.section}** (${item.slideRef}) — ${item.title}: ${item.difference}`);
  }
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 3. Bảng đối chiếu chi tiết từng chương');
  lines.push('');

  for (const { chapter, stats } of chapterRows) {
    lines.push(`### ${chapter.title} — ${chapter.sourceDoc}`);
    lines.push(`> Đã áp dụng **${stats.applied}/${stats.applicable}** mục phù hợp (**${stats.pctApplicable}**), tương ứng **${stats.applied}/${stats.total}** mục toàn chương (**${stats.pctTotal}**).`);
    lines.push('');
    lines.push('| Mục / Slide | Nội dung kiến thức | Trạng thái | Hiện trạng trong `smart_room_aiot` | Khác biệt & Gợi ý trả lời bảo vệ |');
    lines.push('| :--- | :--- | :--- | :--- | :--- |');
    for (const item of chapter.items) {
      const statusText = item.status === 'todo' && item.priority
        ? `${STATUS_BADGE[item.status]} (${PRIORITY_LABEL[item.priority]})`
        : STATUS_BADGE[item.status];
      const combinedNote = `${item.difference} *(Bảo vệ: ${item.defenseNote})*`;
      lines.push(
        `| **${cleanCell(item.section)}**<br>${cleanCell(item.slideRef)} | ${cleanCell(item.title)} | ${cleanCell(statusText)} | ${cleanCell(item.implementation)} | ${cleanCell(combinedNote)} |`
      );
    }
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  lines.push('## 4. Cách cập nhật khi nhóm bổ sung tính năng mới');
  lines.push('1. Cập nhật `status` và mô tả `implementation`/`difference` trong [`docs/lecture_matrix.json`](./lecture_matrix.json).');
  lines.push('2. Chạy lệnh sinh lại báo cáo và tính lại toàn bộ `%`:');
  lines.push('   ```bash');
  lines.push('   cd server && npm run audit-lecture');
  lines.push('   ```');
  lines.push('');

  return {
    markdown: lines.join('\n'),
    overallStats,
    ch3Stats
  };
}

function main() {
  const raw = fs.readFileSync(MATRIX_PATH, 'utf8');
  const matrix = JSON.parse(raw);
  validateMatrix(matrix);

  const { markdown, overallStats, ch3Stats } = buildMarkdown(matrix);
  fs.writeFileSync(OUTPUT_PATH, markdown, 'utf8');

  console.log(`[audit-lecture] Generated ${OUTPUT_PATH}`);
  console.log(
    `[audit-lecture] Overall (5 ch): applied=${overallStats.applied}/${overallStats.applicable} (${overallStats.pctApplicable} applicable) | ${overallStats.applied}/${overallStats.total} (${overallStats.pctTotal} total) | todo=${overallStats.todo}, na=${overallStats.not_applicable}`
  );
  console.log(
    `[audit-lecture] Chapter 3 (2026): applied=${ch3Stats.applied}/${ch3Stats.applicable} (${ch3Stats.pctApplicable} applicable) | ${ch3Stats.applied}/${ch3Stats.total} (${ch3Stats.pctTotal} total) | todo=${ch3Stats.todo}, na=${ch3Stats.not_applicable}`
  );
}

main();
