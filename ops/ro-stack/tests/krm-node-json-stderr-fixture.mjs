// Gate stand-in: timing lines on stderr, the gate result on stdout.
process.stderr.write('[krm-timing] phase=gate ms=12\n[krm-timing] phase=hash ms=34\n');
const mode=process.argv[2];
if(mode==='fail'){process.stderr.write('gate refused\n');process.exit(3);}
process.stdout.write(mode==='invalid'?'not json':JSON.stringify({eligible:true,phase:'web'}));
