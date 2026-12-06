// Same import shape the server would use: static ESM import, compiled to CommonJS (module: nodenext,
// the file is .ts in a "type": "commonjs" package) => require(esm) at runtime.
import { lintSource } from '@secretlint/core';
import { creator as presetRecommend } from '@secretlint/secretlint-rule-preset-recommend';

// Fake AWS key id, built from parts so no scanner sees a literal key in this file.
export const FAKE_AWS_ID = 'AKIA' + 'ZLM7' + 'XB4N' + 'K2PW' + 'R9TD';

export interface Hit {
  ruleId: string;
  messageId: string;
  range: [number, number];
  messageHasValue: boolean;
}

export async function scan(text: string): Promise<Hit[]> {
  const result = await lintSource({
    source: { filePath: '/virtual/transcript.txt', content: text, contentType: 'text' },
    options: {
      config: {
        rules: [
          {
            id: '@secretlint/secretlint-rule-preset-recommend',
            rule: presetRecommend,
            rules: [{ id: '@secretlint/secretlint-rule-aws', options: { enableIDScanRule: true } }],
          },
        ],
      },
    },
  });
  return result.messages.map((m) => ({
    ruleId: m.ruleId,
    messageId: m.messageId,
    range: m.range as [number, number],
    messageHasValue: String(m.message).includes(text.slice(m.range[0], m.range[1])),
  }));
}
