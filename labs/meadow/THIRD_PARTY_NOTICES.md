# 第三方來源

## anime-meadow

- 作者：andrewtdiz（Andrew DiZenzo）
- 網址：https://github.com/andrewtdiz/anime-meadow （版本 2b8ebe1bd25abede1ca88bc25ca9e80ad8ca8ce7）
- 用到的地方：scene/ 的著色器公式、景物擺放與參數，tools/ 的貼圖、岩石、雲的產生方法（程式已重寫；沒有使用對方的圖檔與模型檔）
- 授權：MIT，全文如下

```
MIT License

Copyright (c) 2026 Andrew DiZenzo

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 產生貼圖用的工具（不隨網頁發佈）

- astc-encoder-py 0.1.12（K0lb3），MIT：https://github.com/K0lb3/astc-encoder-py ，內含 Arm 的 astcenc，Apache-2.0：https://github.com/ARM-software/astc-encoder
- 只在 `tools/textures.py` 產生 `scene/tex/*.astc` 時使用，沒有把它的程式放進倉庫。
