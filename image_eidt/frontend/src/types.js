// @ts-check

/** @typedef {'raster'|'reference'|'generated'|'fused'|'annotation'|'text'} LayerKind */

/**
 * @typedef LayerTransform
 * @property {number} x
 * @property {number} y
 * @property {number} scaleX
 * @property {number} scaleY
 * @property {number} angle
 * @property {boolean} flipX
 * @property {boolean} flipY
 */

/**
 * @typedef {'raw'|'original'|'color_light'|'confidence'|'multiband'|'full_original'|'pre_alignment'} FuseMethod
 */

/**
 * @typedef FuseParams
 * @property {FuseMethod} method
 * @property {number} feather
 * @property {number} toneStrength
 * @property {boolean} align
 */

/**
 * @typedef Box
 * @property {number} x
 * @property {number} y
 * @property {number} w
 * @property {number} h
 */

/**
 * @typedef FuseInfo
 * @property {string} rawAssetId
 * @property {string} baseAssetId
 * @property {Box} box
 * @property {Box} contextBox
 * @property {string|null} selectionAssetId
 * @property {'local'|'full'|'patch'} mode
 * @property {FuseParams} params
 */

/**
 * @typedef Layer
 * @property {string} id
 * @property {LayerKind} kind
 * @property {string} name
 * @property {string|null} assetId
 * @property {LayerTransform} transform
 * @property {boolean} visible
 * @property {boolean} locked
 * @property {number} opacity
 * @property {string|null} maskAssetId
 * @property {FuseInfo|null} fuse
 * @property {object|null} vector
 */

/**
 * @typedef AssetRecord
 * @property {string} id
 * @property {number} width
 * @property {number} height
 * @property {HTMLImageElement|HTMLCanvasElement} image
 * @property {string} dataUrl
 * @property {string|null} thumbUrl
 * @property {string|null} backendAssetId
 */

/**
 * @typedef DocumentState
 * @property {number} width
 * @property {number} height
 * @property {Layer[]} layers
 * @property {string|null} mainLayerId
 * @property {string|null} activeLayerId
 * @property {string[]} selectedLayerIds
 * @property {number} revision
 */

/**
 * @typedef ToolPointerEvent
 * @property {number} x
 * @property {number} y
 * @property {number} screenX
 * @property {number} screenY
 * @property {number} button
 * @property {boolean} shiftKey
 * @property {boolean} altKey
 * @property {boolean} ctrlKey
 * @property {PointerEvent|MouseEvent} originalEvent
 */

/**
 * @typedef Tool
 * @property {string} id
 * @property {string} label
 * @property {string} key
 * @property {string} icon
 * @property {string} cursor
 * @property {() => string} hint
 * @property {() => boolean} [enabled]
 * @property {() => void} activate
 * @property {() => void} deactivate
 * @property {(e: ToolPointerEvent) => void} [pointerDown]
 * @property {(e: ToolPointerEvent) => void} [pointerMove]
 * @property {(e: ToolPointerEvent) => void} [pointerUp]
 * @property {(e: ToolPointerEvent) => void} [doubleClick]
 * @property {(e: KeyboardEvent) => boolean} [keyDown]
 * @property {() => boolean} [isBusy]
 * @property {() => void} [commit]
 * @property {() => void} [cancel]
 */

/**
 * @typedef Command
 * @property {string} label
 * @property {() => void|Promise<void>} do
 * @property {() => void|Promise<void>} undo
 */

/**
 * @typedef {'editor'|'roomspace'} WorkspaceMode
 */

/**
 * @typedef {'dark'|'light'} ThemeMode
 */

/**
 * @typedef BrushSettings
 * @property {number} size
 * @property {number} opacity
 * @property {number} flow
 * @property {number} hardness
 */

/**
 * @typedef AppState
 * @property {WorkspaceMode} workspace
 * @property {ThemeMode} theme
 * @property {boolean} panelsVisible
 * @property {boolean} showLayerOutline
 * @property {boolean} showContextBar
 * @property {string} activeToolId
 * @property {string} toolHint
 * @property {boolean} autoSelectLayer
 * @property {'replace'|'add'|'subtract'} selectionOp
 * @property {number} selectionFeather
 * @property {'freehand'|'polygon'} lassoMode
 * @property {'add'|'subtract'} selectBrushMode
 * @property {number} selectBrushSize
 * @property {number} colorSelectTolerance
 * @property {number} colorSelectExpand
 * @property {{r: number, g: number, b: number}|null} colorSelectColor
 * @property {BrushSettings} eraserBrush
 * @property {BrushSettings} maskBrush
 * @property {'hide'|'reveal'} maskBrushMode
 * @property {'stroke'|'always'|'off'} maskOverlayMode
 * @property {number} perspectiveGridDivisions
 * @property {'freehand'|'polyline'|'rect'|'arrow'} annotateMode
 * @property {string} annotateColor
 * @property {number} annotateLineWidth
 * @property {number} textFontSize
 * @property {number} markerNextNumber
 * @property {number} zoom
 * @property {{width: number, height: number}|null} canvasSize
 * @property {string} jobStatus
 * @property {boolean} canUndo
 * @property {boolean} canRedo
 * @property {string} undoLabel
 * @property {string} redoLabel
 */

export {};
