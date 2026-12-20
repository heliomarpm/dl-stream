"use strict";(self.rspackChunk_heliomarpm_dl_stream=self.rspackChunk_heliomarpm_dl_stream||[]).push([[6],{J(e,r,d){d.N(r);var s=d.r("X1"),h=d.r("l4");function a(e){let r={a:"a",blockquote:"blockquote",code:"code",h1:"h1",h2:"h2",h3:"h3",h4:"h4",h5:"h5",hr:"hr",p:"p",strong:"strong",...h.R(),...e.components};return(0,s.jsxs)(s.Fragment,{children:[(0,s.jsxs)(r.h1,{id:"class-hlsdecryptor",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#class-hlsdecryptor",children:"#"}),"Class: HlsDecryptor"]}),`
`,(0,s.jsxs)(r.p,{children:["Handles in-memory AES-128 key caching and segment decryption using ",(0,s.jsx)(r.code,{children:"node:crypto"}),`.
Raw key bytes are never persisted to disk or `,(0,s.jsx)(r.code,{children:"StateStore"}),"."]}),`
`,(0,s.jsxs)(r.h2,{id:"constructors",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#constructors",children:"#"}),"Constructors"]}),`
`,(0,s.jsxs)(r.h3,{id:"constructor",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#constructor",children:"#"}),"Constructor"]}),`
`,(0,s.jsxs)(r.blockquote,{children:[`
`,(0,s.jsxs)(r.p,{children:[(0,s.jsx)(r.strong,{children:"new HlsDecryptor"}),"(): ",(0,s.jsx)(r.code,{children:"HlsDecryptor"})]}),`
`]}),`
`,(0,s.jsxs)(r.h4,{id:"returns",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#returns",children:"#"}),"Returns"]}),`
`,(0,s.jsx)(r.p,{children:(0,s.jsx)(r.code,{children:"HlsDecryptor"})}),`
`,(0,s.jsxs)(r.h2,{id:"methods",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#methods",children:"#"}),"Methods"]}),`
`,(0,s.jsxs)(r.h3,{id:"clearcache",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#clearcache",children:"#"}),"clearCache()"]}),`
`,(0,s.jsxs)(r.blockquote,{children:[`
`,(0,s.jsxs)(r.p,{children:[(0,s.jsx)(r.strong,{children:"clearCache"}),"(): ",(0,s.jsx)(r.code,{children:"void"})]}),`
`]}),`
`,(0,s.jsxs)(r.h4,{id:"returns-1",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#returns-1",children:"#"}),"Returns"]}),`
`,(0,s.jsx)(r.p,{children:(0,s.jsx)(r.code,{children:"void"})}),`
`,(0,s.jsx)(r.hr,{}),`
`,(0,s.jsxs)(r.h3,{id:"decryptsegment",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#decryptsegment",children:"#"}),"decryptSegment()"]}),`
`,(0,s.jsxs)(r.blockquote,{children:[`
`,(0,s.jsxs)(r.p,{children:[(0,s.jsx)(r.strong,{children:"decryptSegment"}),"(",(0,s.jsx)(r.code,{children:"data"}),", ",(0,s.jsx)(r.code,{children:"key"}),", ",(0,s.jsx)(r.code,{children:"iv"}),"): ",(0,s.jsx)(r.code,{children:"Buffer"})]}),`
`]}),`
`,(0,s.jsxs)(r.h4,{id:"parameters",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#parameters",children:"#"}),"Parameters"]}),`
`,(0,s.jsxs)(r.h5,{id:"data",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#data",children:"#"}),"data"]}),`
`,(0,s.jsx)(r.p,{children:(0,s.jsx)(r.code,{children:"Buffer"})}),`
`,(0,s.jsxs)(r.h5,{id:"key",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#key",children:"#"}),"key"]}),`
`,(0,s.jsx)(r.p,{children:(0,s.jsx)(r.code,{children:"Buffer"})}),`
`,(0,s.jsxs)(r.h5,{id:"iv",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#iv",children:"#"}),"iv"]}),`
`,(0,s.jsx)(r.p,{children:(0,s.jsx)(r.code,{children:"Buffer"})}),`
`,(0,s.jsxs)(r.h4,{id:"returns-2",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#returns-2",children:"#"}),"Returns"]}),`
`,(0,s.jsx)(r.p,{children:(0,s.jsx)(r.code,{children:"Buffer"})}),`
`,(0,s.jsx)(r.hr,{}),`
`,(0,s.jsxs)(r.h3,{id:"deriveiv",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#deriveiv",children:"#"}),"deriveIv()"]}),`
`,(0,s.jsxs)(r.blockquote,{children:[`
`,(0,s.jsxs)(r.p,{children:[(0,s.jsx)(r.strong,{children:"deriveIv"}),"(",(0,s.jsx)(r.code,{children:"sequence"}),", ",(0,s.jsx)(r.code,{children:"explicitIvHex?"}),"): ",(0,s.jsx)(r.code,{children:"Buffer"})]}),`
`]}),`
`,(0,s.jsxs)(r.h4,{id:"parameters-1",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#parameters-1",children:"#"}),"Parameters"]}),`
`,(0,s.jsxs)(r.h5,{id:"sequence",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#sequence",children:"#"}),"sequence"]}),`
`,(0,s.jsx)(r.p,{children:(0,s.jsx)(r.code,{children:"number"})}),`
`,(0,s.jsxs)(r.h5,{id:"explicitivhex",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#explicitivhex",children:"#"}),"explicitIvHex?"]}),`
`,(0,s.jsx)(r.p,{children:(0,s.jsx)(r.code,{children:"string"})}),`
`,(0,s.jsxs)(r.h4,{id:"returns-3",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#returns-3",children:"#"}),"Returns"]}),`
`,(0,s.jsx)(r.p,{children:(0,s.jsx)(r.code,{children:"Buffer"})}),`
`,(0,s.jsx)(r.hr,{}),`
`,(0,s.jsxs)(r.h3,{id:"fetchkey",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#fetchkey",children:"#"}),"fetchKey()"]}),`
`,(0,s.jsxs)(r.blockquote,{children:[`
`,(0,s.jsxs)(r.p,{children:[(0,s.jsx)(r.strong,{children:"fetchKey"}),"(",(0,s.jsx)(r.code,{children:"uri"}),", ",(0,s.jsx)(r.code,{children:"options?"}),", ",(0,s.jsx)(r.code,{children:"signal?"}),"): ",(0,s.jsx)(r.code,{children:"Promise"}),"<",(0,s.jsx)(r.code,{children:"Buffer"}),"<",(0,s.jsx)(r.code,{children:"ArrayBufferLike"}),">>"]}),`
`]}),`
`,(0,s.jsxs)(r.h4,{id:"parameters-2",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#parameters-2",children:"#"}),"Parameters"]}),`
`,(0,s.jsxs)(r.h5,{id:"uri",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#uri",children:"#"}),"uri"]}),`
`,(0,s.jsx)(r.p,{children:(0,s.jsx)(r.code,{children:"string"})}),`
`,(0,s.jsxs)(r.h5,{id:"options",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#options",children:"#"}),"options?"]}),`
`,(0,s.jsx)(r.p,{children:(0,s.jsx)(r.a,{href:"/api/interfaces/DownloadRequestOptions.html",children:(0,s.jsx)(r.code,{children:"DownloadRequestOptions"})})}),`
`,(0,s.jsxs)(r.h5,{id:"signal",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#signal",children:"#"}),"signal?"]}),`
`,(0,s.jsx)(r.p,{children:(0,s.jsx)(r.code,{children:"AbortSignal"})}),`
`,(0,s.jsxs)(r.h4,{id:"returns-4",children:[(0,s.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#returns-4",children:"#"}),"Returns"]}),`
`,(0,s.jsxs)(r.p,{children:[(0,s.jsx)(r.code,{children:"Promise"}),"<",(0,s.jsx)(r.code,{children:"Buffer"}),"<",(0,s.jsx)(r.code,{children:"ArrayBufferLike"}),">>"]})]})}function n(){let e=arguments.length>0&&void 0!==arguments[0]?arguments[0]:{},{wrapper:r}={...h.R(),...e.components};return r?(0,s.jsx)(r,{...e,children:(0,s.jsx)(a,{...e})}):a(e)}n.__RSPRESS_PAGE_META={},n.__RSPRESS_PAGE_META["api%2Fclasses%2FHlsDecryptor.md"]={toc:[{id:"constructors",text:"Constructors",depth:2},{id:"constructor",text:"Constructor",depth:3},{id:"returns",text:"Returns",depth:4},{id:"methods",text:"Methods",depth:2},{id:"clearcache",text:"clearCache()",depth:3},{id:"returns-1",text:"Returns",depth:4},{id:"decryptsegment",text:"decryptSegment()",depth:3},{id:"parameters",text:"Parameters",depth:4},{id:"returns-2",text:"Returns",depth:4},{id:"deriveiv",text:"deriveIv()",depth:3},{id:"parameters-1",text:"Parameters",depth:4},{id:"returns-3",text:"Returns",depth:4},{id:"fetchkey",text:"fetchKey()",depth:3},{id:"parameters-2",text:"Parameters",depth:4},{id:"returns-4",text:"Returns",depth:4}],title:"Class: HlsDecryptor",headingTitle:"Class: HlsDecryptor",frontmatter:{}},d.d(r,{},{default:n})}}]);