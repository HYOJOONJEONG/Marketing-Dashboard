const test = require("node:test")
const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")
const ts = require("typescript")
const { JSDOM } = require("jsdom")
const { articleImages } = require("../lib/sales-watch-images.ts")
const { articleUrl } = require("../lib/sales-watch-article-page.ts")
const article = new URL("https://paper.example/news/story")
const naver = "https://n.news.naver.com/article/000/123"

test("decodes Naver query entities, ranks the body and ignores related stories and QR codes", () => {
  const images = articleImages(
    '<meta property="og:image" content="//img.example/story.jpg?type&#x3D;w800&amp;p=1">' +
    '<article><img data-src="/upload/photo.jpg" src="/blank.gif"><img src="QRCODE_1.jpg"></article>' +
    '<img width="300" src="/other-photo.jpg">', article)
  assert.deepEqual(images, ["https://img.example/story.jpg?type=w800&p=1", "https://paper.example/upload/photo.jpg"])
})

test("collects JSON-LD, responsive and lazy-loaded images relative to the final article", () => {
  const images = articleImages(
    '<script type="application/ld+json">{"@graph":[{"@type":"NewsArticle","image":[{"url":"main.jpg"}]}]}</script>' +
    '<article><picture><source srcset="mobile.webp 320w, large.webp 900w"><img data-original="main.jpg"></picture>' +
    '<img data-lazy-src="/uploads/2026/a.jpg"></article>', article)
  assert.equal(images[0], "https://paper.example/news/main.jpg")
  assert.equal(images.length, 4)
  assert.ok(images.includes("https://paper.example/uploads/2026/a.jpg"))
})

test("does not turn absent metadata into an article URL or pick adverts", () => {
  assert.deepEqual(articleImages('<meta property="og:image" content=""><article><img src="/ad/a.jpg"><img src="/logo.png"></article>', article), [])
  assert.deepEqual(articleImages('<article><img src="data:image/png;base64,AAA"><img src="https://127.0.0.1/p.jpg"></article>', article), [])
})

test("normalizes links and does not follow credentials, IP literals or custom ports", () => {
  assert.equal(articleUrl("http://paper.example/a")?.href, "https://paper.example/a")
  assert.equal(articleUrl("../new", article)?.href, "https://paper.example/new")
  for (const url of ["https://user@paper.example/", "https://127.0.0.1/", "https://[::1]/", "https://paper.example:8000/", "file:///data"]) {
    assert.equal(articleUrl(url), undefined)
  }
})

test("thumbnail recovers from a broken supplied image, original, then uses Naver before showing empty", async t => {
  const dom = new JSDOM("<div id='root'></div>")
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = require("react")
  const root = require("react-dom/client").createRoot(document.getElementById("root"))
  t.after(() => { React.act(() => root.unmount()); dom.window.close() })
  const source = readFileSync(require.resolve("../components/sales-watch-preview.tsx"), "utf8")
  const isolated = source.slice(source.indexOf("function NewsThumbnail("), source.indexOf("type FinanceJob ="))
  const { outputText } = ts.transpileModule(isolated, {compilerOptions: {jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022}})
  const requested = []
  const fetch = async url => {
    const link = new URL(url, article).searchParams.get("url")
    requested.push(link)
    return Response.json({ images: link === naver ? ["https://cdn.example/final.jpg"] :
      ["https://cdn.example/first.jpg", "https://cdn.example/second.jpg"] })
  }
  const Thumb = new Function("React", "fetch", "const {useEffect,useState,useRef}=React; const ImageIcon='i';" +
    outputText + ";return NewsThumbnail")(React, fetch)
  await React.act(async () => root.render(React.createElement(Thumb, {
    articleUrl: article.href, naverUrl: naver, providedImage: "https://cdn.example/broken.jpg", kind: "기타",
  })))
  for (const name of ["broken", "first", "second", "final"]) {
    const img = document.querySelector("img")
    assert.equal(img?.src, "https://cdn.example/" + name + ".jpg")
    await React.act(async () => img.dispatchEvent(new window.Event("error")))
  }
  assert.deepEqual(requested, [article.href, naver])
  assert.match(document.body.textContent, /이미지 없음/)
})
