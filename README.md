# AscendSkill 全文搜索（GitHub Pages）

AscendSkill 用户手册的静态全文搜索页，覆盖 GitCode Wiki `AscendSkillLearning` 已发布的 **365 个内容页**（367 页不含 `_Sidebar` / `_Footer`）与 **300 个 Skill**。

- 在线访问：<https://maxwen2026.github.io/ascend-skill-search/>
- Wiki 首页：<https://gitcode.com/MaxWen2026/AscendSkillLearning/wiki/Home>
- 检索中心：<https://gitcode.com/MaxWen2026/AscendSkillLearning/wiki/search-center>

## 功能

- 即时搜索，按相关度排序（标题 / 关键词 / 摘要 / 标题层级 / 正文加权，BM25 风格）
- 中文二元组切分（无需空格）、英文 / 专名 / 代码名匹配
- 拼音全拼（`lianghua`）与首字母（`tlyh`）
- 同义词扩展（“爆显存”→ OOM / 显存不足、“精度不对”→ 对齐 / 误差、“卡住”→ hang / 无响应）
- 英文拼写纠错（`quantizaton` → `quantization`）与「完整短语」匹配
- 摘要与标题高亮、按项目 / 类型筛选、热门搜索、最近搜索、键盘上下选择
- 结果链接直接跳回 GitCode Wiki 原文页面

## 文件

| 文件 | 说明 |
| --- | --- |
| `index.html` | 搜索页结构 |
| `styles.css` | 响应式样式（亮 / 暗色） |
| `search-core.js` | 纯前端检索引擎（分词、BM25 排序、高亮、纠错、摘要） |
| `app.js` | 页面交互（URL 状态、筛选、键盘导航、历史） |
| `search-index.json` | 静态索引（365 篇正文 + 元数据 + 拼音字段，约 6 MB） |
| `.nojekyll` | 关闭 GitHub Pages 的 Jekyll 处理，原样发布静态文件 |

## 本地运行

```powershell
python -m http.server 8000
# 打开 http://localhost:8000/
```

## 更新与重新发布

索引由 `_work/build_search_site.py` 从 `_work/wiki_out/*.md` 与 `_work/unified_skills.json` 生成；发布由 `_work/deploy_search_pages.py` 通过 GitHub REST API 完成（无需 git 命令）。

本仓库只做静态索引与检索，不修改四个源项目仓库；内容以 GitCode Wiki 为准。
