const mongoose = require('mongoose');
const { CompanySchema } = require('./src/schemas/company');

async function main() {
  await mongoose.connect('mongodb://database:27017/vipuro');
  const Company = mongoose.model('Company', CompanySchema);
  const companies = await Company.find({});
  console.log('Companies:', companies.map(c => ({ name: c.name, promToken: c.promToken })));
  process.exit(0);
}
main().catch(console.error);
