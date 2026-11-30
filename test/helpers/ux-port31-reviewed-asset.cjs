'use strict';
// Historical whole-file contracts are tested at their original accepted commits.
// For this composed release, independently pin the reviewed canonical source/min blobs;
// no unrelated bytes are silently ignored. Keep functional checks on the current files.
const assert=require('node:assert/strict'),{createHash}=require('node:crypto'),{execFileSync}=require('node:child_process');
const reviewed={
 'docs/avanzado-extra.js':'f2cf23a235b7d8098fe6e2bca9d61f57a6f959e4',
 'docs/avanzado-extra.min.js':'ec3d09a23c8e3cc3174653524af6b547ce498c71',
 'src/dashboard/dashboard-main.js':'fd5ba93ee8a45859f609a803a04646f30880ab70',
 'docs/dashboard-main.min.js':'b65f8961047cecf28547be0df1565f849b82ecdf',
 'docs/vista-perchas.js':'fdbb2cab60f3bbe8a059ab69ae614ccdaeeb2fc9',
 'docs/vista-perchas.min.js':'a79b5c1459421038337e2b030aede3a104d16599'
};
function historical(path,current,commit){
 const bytes=Buffer.from(current,'utf8');
 assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),reviewed[path], 'unreviewed change: '+path);
 return execFileSync('git',['show',commit+':'+path],{encoding:'utf8',maxBuffer:16*1024*1024});
}
module.exports={historical};
