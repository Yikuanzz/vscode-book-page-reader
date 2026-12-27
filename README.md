# 书页阅读器

在 VS Code 的编辑器标签页中阅读本地图书。主题滤镜让书页的纸面和字迹使用编辑器的背景色、前景色，可搭配 One Dark Pro 等主题。彩页、插图和注音可以切回原色对照。

## 安装和使用

1. 从 GitHub 仓库的 **Releases** 下载最新版 `.vsix`。
2. 在桌面版 VS Code（1.85 或更新版本）打开扩展视图，从右上角菜单选择 **从 VSIX 安装…**。
3. 在资源管理器中右键图书，选择 **打开方式 → 书页阅读器**。已打开的标签页也可以通过 **重新打开方式** 切换。
4. 用左右方向键或工具栏按钮翻页，在页码框中输入页码可跳转。使用缩放和主题滤镜调整阅读视图，重新打开文件时可以续读。

## 支持的格式

| 格式 | 阅读方式 |
| --- | --- |
| EPUB | 按书内顺序打开图片页，适合扫描书籍和图像型 EPUB。 |
| PDF | 逐页渲染，适合文字版和扫描版 PDF。当前版本需要可直接打开的 PDF，密码输入暂未支持。 |
| CBZ | 按图片文件名的自然顺序阅读，适合漫画和扫描图集。 |
| TXT | 保留原有缩进，显示行号，可为章节标题、对话和数字着色。 |

图片页和 PDF 版面采用只读显示。扫描页的文字需要 OCR 才能转成可复制或编辑的文本，当前版本提供原页阅读。图书文件在本地读取，阅读位置保存在当前 VS Code 工作区的扩展状态中。

## 本地构建

构建使用 Node.js、npm 和 Python 3.10 或更高版本。在仓库根目录运行以下命令。

```sh
npm pack pdfjs-dist@6.5.438
python scripts/stage_pdfjs.py pdfjs-dist-6.5.438.tgz --destination media/pdfjs
python package_vsix.py --output dist/epub-page-overlay.vsix
```

GitHub Actions 会检查源码并构建安装包。推送与扩展版本一致的 `v<版本>` 标签时，工作流会将 VSIX 上传到对应的 GitHub Release。

## 许可

项目源码使用 [MIT 许可证](LICENSE.txt)。VSIX 随包分发的 PDF.js 及相关资源使用各自的许可，许可文本保存在安装包内的 `media/pdfjs` 目录中。[PDF.js 项目](https://github.com/mozilla/pdf.js)
