# compress-image

`compress-image` 是一个可独立安装的 Agent Skill，用于把静态 PNG、JPEG、WebP 图片压缩为 WebP 或无损 PNG。

它默认保留原图，只有用户明确使用 `--replace` 时才替换源文件。它不负责裁剪、缩放、修图、动画转换或远程图片下载。

## 安装

```bash
npx skills add https://github.com/BruceL017/compress-image
```

仓库根目录保存项目文档、测试和 CI；可安装 Skill 位于 `compress-image/`。

## 使用示例

```text
请使用 $compress-image，把 /work/hero.png 压成 WebP，保留原图。
```

也可以直接运行脚本：

```bash
node compress-image/scripts/main.mjs ./hero.png --format webp --quality 80
node compress-image/scripts/main.mjs ./images --format png --recursive --json
node compress-image/scripts/main.mjs ./hero.webp --format webp --replace
```

默认输出位于原图旁边，命名为 `{stem}-compressed.{format}`。脚本拒绝覆盖已有目标文件。

## 支持范围

| 项目 | 支持 |
|---|---|
| 输入 | 静态 PNG、JPEG、WebP；单文件或目录 |
| 输出 | WebP；无损 PNG |
| 默认 WebP 质量 | 80，可设置 1–100 |
| 批处理 | 当前目录；显式 `--recursive` 后递归 |
| 原图策略 | 默认保留；显式 `--replace` 后替换 |

不支持 GIF、TIFF、AVIF、SVG、动画 WebP、裁剪、缩放和其他图片编辑操作。

## 运行时

需要 Node.js 18.17+ 和 npm。首次运行会通过 npm 把固定版本 `sharp@0.34.5` 安装到用户缓存中的 `compress-image/sharp-0.34.5` 目录；后续直接复用，不会修改已安装的 Skill 目录。

压缩过程会应用 EXIF 朝向，但不会复制 EXIF 等元数据。输出可能因图片内容或格式转换而大于输入，此时仍会保留输出，并报告负压缩率。

## 验证

```bash
npm install
npm test
python3 /path/to/skill-creator/scripts/quick_validate.py compress-image
```

## 来源与许可

本项目基于 [JimLiu/baoyu-skills](https://github.com/JimLiu/baoyu-skills) 的 `baoyu-compress-image`，来源快照为 [`6b7a2e4`](https://github.com/JimLiu/baoyu-skills/commit/6b7a2e417500561a5ecdd0b168332f4142584617)。

项目按 MIT License 分发；上游版权和许可声明已保留。运行时依赖 Sharp 使用 Apache License 2.0。详见 [LICENSE](LICENSE) 和 [NOTICE](NOTICE)。
