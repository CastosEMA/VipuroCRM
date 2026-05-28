const { MongoClient } = require('mongodb');
async function main() {
  const client = new MongoClient('mongodb://database:27017/test');
  await client.connect();
  const db = client.db('test');
  const companies = await db.collection('companies').find({}).toArray();
  console.log('Companies:', companies.map(c => ({ name: c.name, promToken: c.promToken })));
  const users = await db.collection('users').find({}).toArray();
  console.log('Users:', users.map(u => ({ username: u.username, company: u.company })));
  await client.close();
  process.exit(0);
}
main().catch(console.error);
