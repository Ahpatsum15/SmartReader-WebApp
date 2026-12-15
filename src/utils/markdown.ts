import { marked } from 'marked';
import katex from 'katex';

marked.setOptions({
  breaks: true,
  gfm: true
});

function renderKatex(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,
      strict: false
    });
  } catch {
    return tex;
  }
}

export function sanitizeRenderedHtml(html: string): string {
  if (typeof DOMParser === 'undefined') {
    return String(html || '')
      .replace(/<\/?(?:script|style|iframe|object|embed|form|svg|math|img|video|audio|source|link|meta)[^>]*>/gi, '')
      .replace(/\s(?:on\w+|style|background|poster|ping|action|srcdoc)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/javascript\s*:/gi, '');
  }
  const parsed = new DOMParser().parseFromString(String(html || ''), 'text/html');
  parsed.querySelectorAll('script,style,iframe,object,embed,form,svg,img,video,audio,source,link,meta,base').forEach((node) => node.remove());
  for (const node of parsed.body.querySelectorAll('*')) {
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim();
      if (name.startsWith('on') || name === 'src' || name === 'srcset' || name === 'formaction' || name === 'xlink:href') {
        node.removeAttribute(attr.name);
      } else if (name === 'href') {
        try {
          const url = new URL(value, window.location.href);
          if (!['http:', 'https:', 'mailto:'].includes(url.protocol) || value.startsWith('//')) {
            node.removeAttribute(attr.name);
          }
        } catch {
          node.removeAttribute(attr.name);
        }
      } else if (['style', 'background', 'poster', 'ping', 'action', 'srcdoc'].includes(name)) {
        node.removeAttribute(attr.name);
      }
    }
    if (node.tagName === 'A') {
      node.removeAttribute('target');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  }
  return parsed.body.innerHTML;
}

export function renderMarkdownWithMath(rawText: string): string {
  if (!rawText) return '';
  const codeBlocks: string[] = [];
  let text = rawText.replace(/```[\s\S]*?```|`[^`\n]+`/g, (match) => {
    const idx = codeBlocks.length;
    codeBlocks.push(match);
    return `@@CODE_BLOCK_${idx}@@`;
  });

  const mathBlocks: string[] = [];
  const stashMath = (tex: string, display: boolean) => {
    const idx = mathBlocks.length;
    mathBlocks.push(renderKatex(tex, display));
    return `@@MATH_BLOCK_${idx}@@`;
  };

  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => stashMath(tex, true));
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => stashMath(tex, true));
  text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_, tex) => stashMath(tex, false));
  text = text.replace(/\$([^\n$]+?)\$/g, (_, tex) => stashMath(tex, false));

  text = text.replace(/@@CODE_BLOCK_(\d+)@@/g, (_, idx) => codeBlocks[Number(idx)]);

  let html = marked.parse(text, { async: false }) as string;
  html = sanitizeRenderedHtml(html);

  return html.replace(/@@MATH_BLOCK_(\d+)@@/g, (_, idx) => mathBlocks[Number(idx)]);
}
