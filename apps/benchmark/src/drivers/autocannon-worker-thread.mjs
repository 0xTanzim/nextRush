import autocannon from 'autocannon';

const opts = JSON.parse(process.argv[2]);
autocannon(opts, (err, result) => {
  if (err) {
    console.error(err.message);
    process.exit(1);
  }
  process.stdout.write(JSON.stringify(result));
});
