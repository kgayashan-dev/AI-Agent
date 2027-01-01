import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { restoreTimeline } from './chatTimeline.ts';
import { describeFileName } from './pictures.ts';

describe('pictures', () => {
  it('takes a description from a telling file name only', () => {
    assert.equal(describeFileName('Linen_Shirt-front.JPG'), 'linen shirt front');
    assert.equal(describeFileName('OurTerrace (2).jpeg'), 'our terrace');
    assert.equal(describeFileName('team-photo-1920x1080-final.png'), 'team photo');
    for (const name of ['IMG_4821.JPG', 'DSC00012.jpg', 'PXL_20261203_101112.jpg', 'Screenshot 2026-12-31 at 10.11.12.png', 'image.png', '20261231_101500.jpg', 'a1b2c3d4e5f6.webp', 'WhatsApp Image 2026-12-31.jpeg']) {
      assert.equal(describeFileName(name), '', name);
    }
  });

  it('keeps the pictures of a stored message, so it can be sent again with them', () => {
    const pictures = [{ id: 'ast_1', description: 'our terrace' }];
    const [item] = restoreTimeline([{ id: 'm1', role: 'user', content: 'Use these', timestamp: '10:00', pictures }], []);
    assert.deepEqual(item.pictures, pictures);
  });
});
