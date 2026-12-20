"use strict";(self.rspackChunk_heliomarpm_dl_stream=self.rspackChunk_heliomarpm_dl_stream||[]).push([["b"],{ZX(e,r,s){s.N(r);var t=s.r("X1"),d=s.r("l4");function n(e){let r={a:"a",blockquote:"blockquote",code:"code",h1:"h1",h2:"h2",h3:"h3",hr:"hr",p:"p",strong:"strong",...d.R(),...e.components};return(0,t.jsxs)(t.Fragment,{children:[(0,t.jsxs)(r.h1,{id:"interface-hlsoptions",children:[(0,t.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#interface-hlsoptions",children:"#"}),"Interface: HlsOptions"]}),`
`,(0,t.jsxs)(r.h2,{id:"properties",children:[(0,t.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#properties",children:"#"}),"Properties"]}),`
`,(0,t.jsxs)(r.h3,{id:"audiolanguage",children:[(0,t.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#audiolanguage",children:"#"}),"audioLanguage?"]}),`
`,(0,t.jsxs)(r.blockquote,{children:[`
`,(0,t.jsxs)(r.p,{children:[(0,t.jsx)(r.code,{children:"optional"})," ",(0,t.jsx)(r.strong,{children:"audioLanguage?"}),": ",(0,t.jsx)(r.code,{children:"string"})]}),`
`]}),`
`,(0,t.jsx)(r.p,{children:'Preferred audio track language (e.g. "pt", "en").'}),`
`,(0,t.jsx)(r.hr,{}),`
`,(0,t.jsxs)(r.h3,{id:"demuxedwithoutffmpeg",children:[(0,t.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#demuxedwithoutffmpeg",children:"#"}),"demuxedWithoutFfmpeg?"]}),`
`,(0,t.jsxs)(r.blockquote,{children:[`
`,(0,t.jsxs)(r.p,{children:[(0,t.jsx)(r.code,{children:"optional"})," ",(0,t.jsx)(r.strong,{children:"demuxedWithoutFfmpeg?"}),": ",(0,t.jsx)(r.code,{children:'"fail"'})," | ",(0,t.jsx)(r.code,{children:'"separate"'})]}),`
`]}),`
`,(0,t.jsx)(r.p,{children:'Behavior for demuxed streams (separate video/audio) when ffmpeg is unavailable. Defaults to "fail".'}),`
`,(0,t.jsx)(r.hr,{}),`
`,(0,t.jsxs)(r.h3,{id:"ffmpegpath",children:[(0,t.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#ffmpegpath",children:"#"}),"ffmpegPath?"]}),`
`,(0,t.jsxs)(r.blockquote,{children:[`
`,(0,t.jsxs)(r.p,{children:[(0,t.jsx)(r.code,{children:"optional"})," ",(0,t.jsx)(r.strong,{children:"ffmpegPath?"}),": ",(0,t.jsx)(r.code,{children:"string"})]}),`
`]}),`
`,(0,t.jsx)(r.p,{children:'Path to the ffmpeg binary. Defaults to "ffmpeg" in PATH.'}),`
`,(0,t.jsx)(r.hr,{}),`
`,(0,t.jsxs)(r.h3,{id:"quality",children:[(0,t.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#quality",children:"#"}),"quality?"]}),`
`,(0,t.jsxs)(r.blockquote,{children:[`
`,(0,t.jsxs)(r.p,{children:[(0,t.jsx)(r.code,{children:"optional"})," ",(0,t.jsx)(r.strong,{children:"quality?"}),": ",(0,t.jsx)(r.a,{href:"/api/types/HlsQualitySelector.html",children:(0,t.jsx)(r.code,{children:"HlsQualitySelector"})})]}),`
`]}),`
`,(0,t.jsx)(r.p,{children:'Desired quality variant selector. Defaults to "highest".'}),`
`,(0,t.jsx)(r.hr,{}),`
`,(0,t.jsxs)(r.h3,{id:"remux",children:[(0,t.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#remux",children:"#"}),"remux?"]}),`
`,(0,t.jsxs)(r.blockquote,{children:[`
`,(0,t.jsxs)(r.p,{children:[(0,t.jsx)(r.code,{children:"optional"})," ",(0,t.jsx)(r.strong,{children:"remux?"}),": ",(0,t.jsx)(r.code,{children:'"auto"'})," | ",(0,t.jsx)(r.code,{children:'"never"'})," | ",(0,t.jsx)(r.code,{children:'"always"'})]}),`
`]}),`
`,(0,t.jsx)(r.p,{children:'Whether to remux segments via ffmpeg. Defaults to "auto".'}),`
`,(0,t.jsx)(r.hr,{}),`
`,(0,t.jsxs)(r.h3,{id:"segmentconcurrency",children:[(0,t.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#segmentconcurrency",children:"#"}),"segmentConcurrency?"]}),`
`,(0,t.jsxs)(r.blockquote,{children:[`
`,(0,t.jsxs)(r.p,{children:[(0,t.jsx)(r.code,{children:"optional"})," ",(0,t.jsx)(r.strong,{children:"segmentConcurrency?"}),": ",(0,t.jsx)(r.code,{children:"number"})]}),`
`]}),`
`,(0,t.jsx)(r.p,{children:"Number of segments downloaded concurrently. Defaults to 4."})]})}function a(){let e=arguments.length>0&&void 0!==arguments[0]?arguments[0]:{},{wrapper:r}={...d.R(),...e.components};return r?(0,t.jsx)(r,{...e,children:(0,t.jsx)(n,{...e})}):n(e)}a.__RSPRESS_PAGE_META={},a.__RSPRESS_PAGE_META["api%2Finterfaces%2FHlsOptions.md"]={toc:[{id:"properties",text:"Properties",depth:2},{id:"audiolanguage",text:"audioLanguage?",depth:3},{id:"demuxedwithoutffmpeg",text:"demuxedWithoutFfmpeg?",depth:3},{id:"ffmpegpath",text:"ffmpegPath?",depth:3},{id:"quality",text:"quality?",depth:3},{id:"remux",text:"remux?",depth:3},{id:"segmentconcurrency",text:"segmentConcurrency?",depth:3}],title:"Interface: HlsOptions",headingTitle:"Interface: HlsOptions",frontmatter:{}},s.d(r,{},{default:a})}}]);