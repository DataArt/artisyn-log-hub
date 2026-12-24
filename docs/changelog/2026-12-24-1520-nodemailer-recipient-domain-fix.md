# Security update of the mail library

nodemailer is updated to 10.6.11, which fixes a high-severity issue: a specially crafted recipient address
could pass a check of its domain while the email went to another domain.
