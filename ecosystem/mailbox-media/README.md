# 新功能信箱实景素材目录

把真实截图（`.webp` / `.png` / `.jpg`）、动图（`.gif`）或静音演示短片（`.mp4` / `.webm`）放到本目录后，在 `ecosystem/announcements.json` 对应条目中填写即可生效，无需重新打包软件：

```json
"media": [
  {
    "url": "lora-picker.webp",
    "caption": "目录分层筛选与 -5 ~ +5 双向滑块"
  },
  {
    "url": "styles-bilingual.webp",
    "caption": "314 种中英双语画风 3:4 预览"
  }
]
```

说明：
- 单图也可以直接填 `"image_url": "xxx.webp"`；多图推荐使用 `"media": [...]`，支持左右切换与点击全屏放大查看。
- 填写相对文件名时，客户端会自动拼接 GitHub Raw 地址并按镜像源顺序加速加载；若传 `https://` 完整链接也同样支持。
- 本地调试预览时，也可将测试图放到 `public/mailbox/`，并用 `"/mailbox/xxx.webp"` 直接热预览。
- 条目同时配有 `media` 与 `visual` 交互组件时，默认展示真实界面图，右上角会保留轻量的「实景 / 体验」切换入口。
