import { AppURL } from './00_globals.js';
import { RegisterActions } from './00a_actions.js';
import { T } from './00b_i18n.js';
import { E, SplitFileName } from './03_utils.js';
import { EncodeEntities, HTMLToDOM } from './04_dom.js';
import { API } from './05_api.js';
import { CloseThisPopup, ExitFullScreen, Popup } from './06_popup.js';
import { Toast } from './07_search.js';
import {
  ApplyImageTransform, SaveSlideshowRotation, SetSlideshowDisabled,
  SlideshowCommand,
} from './09_slideshow.js';
import { RefreshCurrentFolder } from './16_panes.js';
import { state } from './state.js';

// ====================================================================
// "Save rotation" and a simple crop mode for the slideshow.
//
// RotateImage (09_slideshow.js) only turns the picture on screen and
// saves a display tag. These send `/_fileapi/transformimage`, which
// bakes the turn (and a crop, drawn on the picture as it is shown) into
// the file — as a new "(Edited)" sibling or over the original, which the
// server keeps in the trash.

// Extensions the server can write back in their own format.
var IMAGE_EDIT_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tif', 'tiff']);

// The transform waiting for the new-or-replace choice.
var gPendingImageTransform = null;

// Crop drag state: the start point, in client pixels.
var gCropDrag = null;

// ====================================================================
// Called by ChangeImage: the edit buttons only work on a writable,
// transformable picture that is a real file (not a comic page).
export function UpdateImageEditControls(href, kind)
{
  let ext = SplitFileName(String(href || '').split('?')[0])[1].toLowerCase();
  let off = !state.canwrite || kind !== 'image' || state.slideshowbook
    || !IMAGE_EDIT_EXTENSIONS.has(ext);

  SetSlideshowDisabled('.SlideshowSaveRotation', off);
  SetSlideshowDisabled('.SlideshowCrop', off);
}

function CurrentSlideshowHref()
{
  return (state.slideshowhrefs || [])[state.slideshowposition];
}

function NormalizedImageAngle()
{
  return ((state.imageangle % 360) + 360) % 360;
}

// ====================================================================
function SaveRotation()
{
  let href  = CurrentSlideshowHref();
  let angle = NormalizedImageAngle();

  if (!href)
  {
    return;
  }

  if (!angle)
  {
    Toast(T('Rotate the photo first, then save the rotation.'), 3000, 'info');
    return;
  }

  ChooseImageSaveMode({ filepath: href, rotate: angle });
}

// Asks where the result goes. `transform` is the request minus `mode`.
function ChooseImageSaveMode(transform)
{
  gPendingImageTransform = transform;

  Popup(
    `<div class="Pad50 whiteb Bordered Raised ImageSaveDialog">
      <h2>${EncodeEntities(T('Save edited photo'))}</h2>
      <p>
        <a class="Color3" data-action="imageedit.savenew">${EncodeEntities(T('Save as a new file'))}</a>
        <a class="Color1" data-action="imageedit.savereplace">${EncodeEntities(T('Replace the original'))}</a>
        <a class="Color2" data-action="imageedit.cancel">${EncodeEntities(T('Cancel'))}</a>
      </p>
      <p class="ImageSaveNote">${EncodeEntities(T('A replaced original goes to the trash, where it can be restored.'))}</p>
    </div>`,
    { closeonmouseout: 0, width: 'min(30em, 92vw)' }
  );
}

async function SaveImageTransform(mode)
{
  let transform = gPendingImageTransform;

  gPendingImageTransform = null;

  if (!transform)
  {
    return;
  }

  let request = Object.assign({}, transform, { mode: mode });
  let response = await API('/_fileapi/transformimage', request, { operationLabel: T('Saving the photo') });

  if (!response)
  {
    return;
  }

  let href = transform.filepath;

  if (mode === 'replace')
  {
    // The pixels now carry the turn, so the display tag must not add it
    // again.
    if (state.gSlideshowRotations[href])
    {
      SaveSlideshowRotation(href, 0, state.gSlideshowRotations[href]);
      state.gSlideshowRotations[href] = 0;
    }

    ShowReplacedImage(href);
    Toast(T('Saved over the original'), 2500, 'success');
  }
  else
  {
    Toast(T('Saved as') + ' ' + response.path, 4000, 'success');
  }

  if (typeof RefreshCurrentFolder === 'function')
  {
    RefreshCurrentFolder();
  }
}

// Repaints the current slide past the browser's cached copy.
function ShowReplacedImage(href)
{
  let fsimage = E('.FullScreenImage');

  state.imageangle = 0;

  if (fsimage && href === CurrentSlideshowHref())
  {
    fsimage.style.backgroundImage = 'url("' + AppURL(href) + '?v=' + Date.now() + '")';
  }

  ApplyImageTransform();
}

// ====================================================================
// Crop mode: a stage of its own over the slideshow, showing the photo
// turned as it is on screen. The selection is measured against the
// turned picture, which is the frame the server crops in (it rotates
// first).
function StartCropMode()
{
  let href = CurrentSlideshowHref();

  if (!href || E('.CropStage'))
  {
    return;
  }

  let angle = NormalizedImageAngle();

  document.body.appendChild(
    HTMLToDOM(
      `<div class="FullScreen CropStage" data-angle="${angle}">
        <div class="CropArea"><img class="CropImage" alt="" draggable="false"></div>
        <div class="CropBox" hidden></div>
        <div class="CropBar">
          <span class="CropHint">${EncodeEntities(T('Drag over the photo to choose the area to keep'))}</span>
          <a class="Color3" data-action="crop.apply">${EncodeEntities(T('Crop'))}</a>
          <a class="Color2" data-action="crop.cancel">${EncodeEntities(T('Cancel'))}</a>
        </div>
      </div>`
    )
  );

  let img = E('.CropImage');

  img.style.transform = `rotate(${angle}deg)`;
  img.classList.toggle('CropQuarterTurn', angle % 180 !== 0);
  img.setAttribute('src', AppURL(href));
  img.dataset.href = href;

  let area = E('.CropArea');

  area.addEventListener('pointerdown', OnCropPointerDown);
  area.addEventListener('pointermove', OnCropPointerMove);
  area.addEventListener('pointerup', OnCropPointerUp);
  area.addEventListener('pointercancel', OnCropPointerUp);
}

// The client-pixel point, clamped to the picture's on-screen box.
function CropClamp(e, box)
{
  return {
    x: Math.min(Math.max(e.clientX, box.left), box.right),
    y: Math.min(Math.max(e.clientY, box.top), box.bottom),
  };
}

function OnCropPointerDown(e)
{
  let img = E('.CropImage');

  if (!img)
  {
    return;
  }

  e.preventDefault();
  e.currentTarget.setPointerCapture && e.currentTarget.setPointerCapture(e.pointerId);

  gCropDrag = CropClamp(e, img.getBoundingClientRect());
  DrawCropBox(gCropDrag, gCropDrag);
}

function OnCropPointerMove(e)
{
  let img = E('.CropImage');

  if (!gCropDrag || !img)
  {
    return;
  }

  DrawCropBox(gCropDrag, CropClamp(e, img.getBoundingClientRect()));
}

function OnCropPointerUp()
{
  gCropDrag = null;
}

function DrawCropBox(a, b)
{
  let box = E('.CropBox');

  if (!box)
  {
    return;
  }

  box.hidden       = false;
  box.style.left   = Math.min(a.x, b.x) + 'px';
  box.style.top    = Math.min(a.y, b.y) + 'px';
  box.style.width  = Math.abs(a.x - b.x) + 'px';
  box.style.height = Math.abs(a.y - b.y) + 'px';
}

// ====================================================================
// A selection (client pixels) over a picture drawn at `box` (its
// on-screen bounding box, turned), as an integer pixel rectangle of the
// turned image. `natural` is the unturned decoded size; a quarter turn
// swaps it. Null when the selection is too small to mean anything.
export function CropRectFromSelection(sel, box, natural, angle)
{
  let quarter = angle % 180 !== 0;
  let fullw   = quarter ? natural.h : natural.w;
  let fullh   = quarter ? natural.w : natural.h;

  if (!box.width || !box.height || !fullw || !fullh)
  {
    return null;
  }

  let sx = fullw / box.width;
  let sy = fullh / box.height;

  let x0 = Math.max(0, Math.round((sel.left - box.left) * sx));
  let y0 = Math.max(0, Math.round((sel.top - box.top) * sy));
  let x1 = Math.min(fullw, Math.round((sel.left + sel.width - box.left) * sx));
  let y1 = Math.min(fullh, Math.round((sel.top + sel.height - box.top) * sy));

  if (x1 - x0 < 2 || y1 - y0 < 2)
  {
    return null;
  }

  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

function ApplyCrop(el)
{
  let stage = E('.CropStage');
  let img   = E('.CropImage');
  let box   = E('.CropBox');

  if (!stage || !img || !box || box.hidden)
  {
    Toast(T('Drag over the photo to choose the area to keep'), 2500, 'info');
    return;
  }

  let angle = parseInt(stage.dataset.angle, 10) || 0;
  let rect  = CropRectFromSelection(
    box.getBoundingClientRect(),
    img.getBoundingClientRect(),
    { w: img.naturalWidth, h: img.naturalHeight },
    angle
  );

  if (!rect)
  {
    Toast(T('The selected area is too small'), 2500, 'error');
    return;
  }

  let href = img.dataset.href;

  ExitFullScreen(el);

  let transform = { filepath: href, crop: rect };

  if (angle)
  {
    transform.rotate = angle;
  }

  ChooseImageSaveMode(transform);
}

RegisterActions({
  'slide.saverotation':    SlideshowCommand(() => SaveRotation()),
  'slide.crop':            SlideshowCommand(() => StartCropMode()),
  'crop.apply':            (e, el) => ApplyCrop(el),
  'crop.cancel':           (e, el) => ExitFullScreen(el),
  'imageedit.savenew':     (e, el) => { CloseThisPopup(el); SaveImageTransform('new'); },
  'imageedit.savereplace': (e, el) => { CloseThisPopup(el); SaveImageTransform('replace'); },
  'imageedit.cancel':      (e, el) => { gPendingImageTransform = null; CloseThisPopup(el); },
});
