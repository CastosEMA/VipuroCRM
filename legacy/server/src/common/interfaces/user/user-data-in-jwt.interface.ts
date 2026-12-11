export interface IUserDataInJwt {
  sub: string;       // user id
  companyId: string; // company id (tenant)
  role: string;      // user role
}
