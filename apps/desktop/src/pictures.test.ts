import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { restoreTimeline } from './chatTimeline.ts';
import { type Attachment, chooseRole, describeFileName, roleOf } from './pictures.ts';

describe('pictures', () => {
  it('takes a description from a telling file name only', () => {
    assert.equal(describeFileName('Linen_Shirt-front.JPG'), 'linen shirt front');
    assert.equal(describeFileName('OurTerrace (2).jpeg'), 'our terrace');
    assert.equal(describeFileName('team-photo-1920x1080-final.png'), 'team photo');
    for (const name of ['IMG_4821.JPG', 'DSC00012.jpg', 'PXL_20261203_101112.jpg', 'Screenshot 2026-12-31 at 10.11.12.png', 'image.png', '20261231_101500.jpg', 'a1b2c3d4e5f6.webp', 'WhatsApp Image 2026-12-31.jpeg']) {
      assert.equal(describeFileName(name), '', name);
    }
  });

  it('takes a single picture for a design when the message says so, and the choice of the user first', () => {
    const shot = { name: 'image.png' };
    for (const said of ['refer this image and kindly build this website', 'Create a website that looks like this', 'build a shop based on this screenshot', 'make it like this picture', 'I want to build this UI', 'follow the attached design']) {
      assert.equal(roleOf(shot, 1, said), 'design', said);
      assert.equal(roleOf(shot, 2, said), 'picture', 'several pictures need a choice');
      assert.equal(roleOf({ ...shot, role: 'picture' }, 1, said), 'picture');
    }
    for (const said of ['Use this picture on the home page', 'I would like this picture at the top', "I'd like the photo bigger", 'Here is our terrace', 'build a website for my bakery', '']) assert.equal(roleOf(shot, 1, said), 'picture', said);
    assert.equal(roleOf({ name: 'shop-ui.png' }, 1, ''), 'design');
    assert.equal(roleOf({ name: 'fruit.png' }, 1, ''), 'picture');
  });

  it('has one design at a time', () => {
    const list = ['a', 'b'].map((key) => ({ key }) as Attachment);
    const second = chooseRole(chooseRole(list, 'a', 'design'), 'b', 'design');
    assert.deepEqual(second.map((a) => a.role), ['picture', 'design']);
  });

  it('keeps the pictures of a stored message, so it can be sent again with them', () => {
    const pictures = [{ id: 'ast_1', description: 'our terrace' }];
    const [item] = restoreTimeline([{ id: 'm1', role: 'user', content: 'Use these', timestamp: '10:00', pictures }], []);
    assert.deepEqual(item.pictures, pictures);
  });
});
