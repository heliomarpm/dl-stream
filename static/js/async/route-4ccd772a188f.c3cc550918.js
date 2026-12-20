"use strict";(self.rspackChunk_heliomarpm_dl_stream=self.rspackChunk_heliomarpm_dl_stream||[]).push([["6x"],{p(e,r,i){i.N(r);var d=i.r("X1"),n=i.r("l4");function s(e){let r={a:"a",blockquote:"blockquote",code:"code",h1:"h1",h2:"h2",h3:"h3",h4:"h4",h5:"h5",p:"p",strong:"strong",...n.R(),...e.components};return(0,d.jsxs)(d.Fragment,{children:[(0,d.jsxs)(r.h1,{id:"variable-filehelper",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#variable-filehelper",children:"#"}),"Variable: FileHelper"]}),`
`,(0,d.jsxs)(r.blockquote,{children:[`
`,(0,d.jsxs)(r.p,{children:[(0,d.jsx)(r.code,{children:"const"})," ",(0,d.jsx)(r.strong,{children:"FileHelper"}),": ",(0,d.jsx)(r.code,{children:"object"})]}),`
`]}),`
`,(0,d.jsxs)(r.h2,{id:"type-declaration",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#type-declaration",children:"#"}),"Type Declaration"]}),`
`,(0,d.jsxs)(r.h3,{id:"ensuredir",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#ensuredir",children:"#"}),"ensureDir()"]}),`
`,(0,d.jsxs)(r.blockquote,{children:[`
`,(0,d.jsxs)(r.p,{children:[(0,d.jsx)(r.strong,{children:"ensureDir"}),"(",(0,d.jsx)(r.code,{children:"directory"}),"): ",(0,d.jsx)(r.code,{children:"Promise"}),"<",(0,d.jsx)(r.code,{children:"void"}),">"]}),`
`]}),`
`,(0,d.jsx)(r.p,{children:"Ensures that a directory exists. If the directory does not exist, it will be created recursively."}),`
`,(0,d.jsxs)(r.h4,{id:"parameters",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#parameters",children:"#"}),"Parameters"]}),`
`,(0,d.jsxs)(r.h5,{id:"directory",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#directory",children:"#"}),"directory"]}),`
`,(0,d.jsx)(r.p,{children:(0,d.jsx)(r.code,{children:"string"})}),`
`,(0,d.jsx)(r.p,{children:"The path of the directory to ensure."}),`
`,(0,d.jsxs)(r.h4,{id:"returns",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#returns",children:"#"}),"Returns"]}),`
`,(0,d.jsxs)(r.p,{children:[(0,d.jsx)(r.code,{children:"Promise"}),"<",(0,d.jsx)(r.code,{children:"void"}),">"]}),`
`,(0,d.jsx)(r.p,{children:"A promise that resolves when the directory is ensured."}),`
`,(0,d.jsxs)(r.h3,{id:"getfilename",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#getfilename",children:"#"}),"getFileName()"]}),`
`,(0,d.jsxs)(r.blockquote,{children:[`
`,(0,d.jsxs)(r.p,{children:[(0,d.jsx)(r.strong,{children:"getFileName"}),"(",(0,d.jsx)(r.code,{children:"url"}),"): ",(0,d.jsx)(r.code,{children:"string"})," | ",(0,d.jsx)(r.code,{children:"undefined"})]}),`
`]}),`
`,(0,d.jsx)(r.p,{children:"Returns the file name from a given URL."}),`
`,(0,d.jsxs)(r.h4,{id:"parameters-1",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#parameters-1",children:"#"}),"Parameters"]}),`
`,(0,d.jsxs)(r.h5,{id:"url",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#url",children:"#"}),"url"]}),`
`,(0,d.jsx)(r.p,{children:(0,d.jsx)(r.code,{children:"string"})}),`
`,(0,d.jsx)(r.p,{children:"The URL from which to extract the file name."}),`
`,(0,d.jsxs)(r.h4,{id:"returns-1",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#returns-1",children:"#"}),"Returns"]}),`
`,(0,d.jsxs)(r.p,{children:[(0,d.jsx)(r.code,{children:"string"})," | ",(0,d.jsx)(r.code,{children:"undefined"})]}),`
`,(0,d.jsx)(r.p,{children:"The extracted file name, or undefined if the URL does not contain a file name."}),`
`,(0,d.jsxs)(r.h3,{id:"getfilenamefromcontentdisposition",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#getfilenamefromcontentdisposition",children:"#"}),"getFileNameFromContentDisposition()"]}),`
`,(0,d.jsxs)(r.blockquote,{children:[`
`,(0,d.jsxs)(r.p,{children:[(0,d.jsx)(r.strong,{children:"getFileNameFromContentDisposition"}),"(",(0,d.jsx)(r.code,{children:"header"}),"): ",(0,d.jsx)(r.code,{children:"string"})," | ",(0,d.jsx)(r.code,{children:"undefined"})]}),`
`]}),`
`,(0,d.jsxs)(r.p,{children:["Extracts and sanitizes a file name from a ",(0,d.jsx)(r.code,{children:"Content-Disposition"}),` header value.
Prefers RFC 5987 `,(0,d.jsx)(r.code,{children:"filename*"})," over ",(0,d.jsx)(r.code,{children:"filename"}),"."]}),`
`,(0,d.jsxs)(r.h4,{id:"parameters-2",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#parameters-2",children:"#"}),"Parameters"]}),`
`,(0,d.jsxs)(r.h5,{id:"header",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#header",children:"#"}),"header"]}),`
`,(0,d.jsxs)(r.p,{children:[(0,d.jsx)(r.code,{children:"string"})," | ",(0,d.jsx)(r.code,{children:"null"})," | ",(0,d.jsx)(r.code,{children:"undefined"})]}),`
`,(0,d.jsxs)(r.h4,{id:"returns-2",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#returns-2",children:"#"}),"Returns"]}),`
`,(0,d.jsxs)(r.p,{children:[(0,d.jsx)(r.code,{children:"string"})," | ",(0,d.jsx)(r.code,{children:"undefined"})]}),`
`,(0,d.jsxs)(r.h3,{id:"resolveconflictpath",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#resolveconflictpath",children:"#"}),"resolveConflictPath()"]}),`
`,(0,d.jsxs)(r.blockquote,{children:[`
`,(0,d.jsxs)(r.p,{children:[(0,d.jsx)(r.strong,{children:"resolveConflictPath"}),"(",(0,d.jsx)(r.code,{children:"directory"}),", ",(0,d.jsx)(r.code,{children:"fileName"}),", ",(0,d.jsx)(r.code,{children:"policy?"}),"): ",(0,d.jsx)(r.code,{children:"Promise"}),"<",(0,d.jsx)(r.code,{children:"ResolvedConflictPath"}),">"]}),`
`]}),`
`,(0,d.jsx)(r.p,{children:"Resolves the destination path according to the configured conflict policy."}),`
`,(0,d.jsxs)(r.h4,{id:"parameters-3",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#parameters-3",children:"#"}),"Parameters"]}),`
`,(0,d.jsxs)(r.h5,{id:"directory-1",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#directory-1",children:"#"}),"directory"]}),`
`,(0,d.jsx)(r.p,{children:(0,d.jsx)(r.code,{children:"string"})}),`
`,(0,d.jsxs)(r.h5,{id:"filename",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#filename",children:"#"}),"fileName"]}),`
`,(0,d.jsx)(r.p,{children:(0,d.jsx)(r.code,{children:"string"})}),`
`,(0,d.jsxs)(r.h5,{id:"policy",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#policy",children:"#"}),"policy?"]}),`
`,(0,d.jsxs)(r.p,{children:[(0,d.jsx)(r.a,{href:"/api/types/ConflictPolicy.html",children:(0,d.jsx)(r.code,{children:"ConflictPolicy"})})," = ",(0,d.jsx)(r.code,{children:'"overwrite"'})]}),`
`,(0,d.jsxs)(r.h4,{id:"returns-3",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#returns-3",children:"#"}),"Returns"]}),`
`,(0,d.jsxs)(r.p,{children:[(0,d.jsx)(r.code,{children:"Promise"}),"<",(0,d.jsx)(r.code,{children:"ResolvedConflictPath"}),">"]}),`
`,(0,d.jsxs)(r.h3,{id:"sanitizefilename",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#sanitizefilename",children:"#"}),"sanitizeFileName()"]}),`
`,(0,d.jsxs)(r.blockquote,{children:[`
`,(0,d.jsxs)(r.p,{children:[(0,d.jsx)(r.strong,{children:"sanitizeFileName"}),"(",(0,d.jsx)(r.code,{children:"name"}),"): ",(0,d.jsx)(r.code,{children:"string"})," | ",(0,d.jsx)(r.code,{children:"undefined"})]}),`
`]}),`
`,(0,d.jsx)(r.p,{children:"Sanitizes a candidate file name to prevent path traversal and strip control characters."}),`
`,(0,d.jsxs)(r.h4,{id:"parameters-4",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#parameters-4",children:"#"}),"Parameters"]}),`
`,(0,d.jsxs)(r.h5,{id:"name",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#name",children:"#"}),"name"]}),`
`,(0,d.jsxs)(r.p,{children:[(0,d.jsx)(r.code,{children:"string"})," | ",(0,d.jsx)(r.code,{children:"undefined"})]}),`
`,(0,d.jsxs)(r.h4,{id:"returns-4",children:[(0,d.jsx)(r.a,{className:"rp-header-anchor","aria-hidden":"true",tabIndex:"-1",href:"#returns-4",children:"#"}),"Returns"]}),`
`,(0,d.jsxs)(r.p,{children:[(0,d.jsx)(r.code,{children:"string"})," | ",(0,d.jsx)(r.code,{children:"undefined"})]})]})}function a(){let e=arguments.length>0&&void 0!==arguments[0]?arguments[0]:{},{wrapper:r}={...n.R(),...e.components};return r?(0,d.jsx)(r,{...e,children:(0,d.jsx)(s,{...e})}):s(e)}a.__RSPRESS_PAGE_META={},a.__RSPRESS_PAGE_META["api%2Fvariables%2FFileHelper.md"]={toc:[{id:"type-declaration",text:"Type Declaration",depth:2},{id:"ensuredir",text:"ensureDir()",depth:3},{id:"parameters",text:"Parameters",depth:4},{id:"returns",text:"Returns",depth:4},{id:"getfilename",text:"getFileName()",depth:3},{id:"parameters-1",text:"Parameters",depth:4},{id:"returns-1",text:"Returns",depth:4},{id:"getfilenamefromcontentdisposition",text:"getFileNameFromContentDisposition()",depth:3},{id:"parameters-2",text:"Parameters",depth:4},{id:"returns-2",text:"Returns",depth:4},{id:"resolveconflictpath",text:"resolveConflictPath()",depth:3},{id:"parameters-3",text:"Parameters",depth:4},{id:"returns-3",text:"Returns",depth:4},{id:"sanitizefilename",text:"sanitizeFileName()",depth:3},{id:"parameters-4",text:"Parameters",depth:4},{id:"returns-4",text:"Returns",depth:4}],title:"Variable: FileHelper",headingTitle:"Variable: FileHelper",frontmatter:{}},i.d(r,{},{default:a})}}]);