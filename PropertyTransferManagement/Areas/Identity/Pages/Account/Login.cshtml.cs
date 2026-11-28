using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;
using PropertyTransferManagement.Models;

namespace PropertyTransferManagement.Areas.Identity.Pages.Account
{
    /// <summary>
    /// Login. An unconfirmed account is asked to open its confirmation link,
    /// and deactivated accounts cannot sign in.
    /// </summary>
    [AllowAnonymous]
    public class LoginModel : PageModel
    {
        private readonly SignInManager<ApplicationUser> _signInManager;
        private readonly UserManager<ApplicationUser> _userManager;

        public LoginModel(SignInManager<ApplicationUser> signInManager, UserManager<ApplicationUser> userManager)
        {
            _signInManager = signInManager;
            _userManager = userManager;
        }

        [BindProperty]
        public InputModel Input { get; set; } = new();

        public string? ReturnUrl { get; set; }

        public class InputModel
        {
            [Required, EmailAddress]
            public string Email { get; set; } = string.Empty;

            [Required, DataType(DataType.Password)]
            public string Password { get; set; } = string.Empty;

            [Display(Name = "Remember me?")]
            public bool RememberMe { get; set; }
        }

        public async Task OnGetAsync(string? returnUrl = null)
        {
            ReturnUrl = returnUrl;
            await HttpContext.SignOutAsync(IdentityConstants.ExternalScheme);
        }

        public async Task<IActionResult> OnPostAsync(string? returnUrl = null)
        {
            // Only go back to pages of this site; anything else goes home.
            returnUrl = Url.IsLocalUrl(returnUrl) ? returnUrl : Url.Content("~/");
            ReturnUrl = returnUrl;
            if (!ModelState.IsValid) return Page();

            var user = await _userManager.FindByEmailAsync(Input.Email.Trim());
            if (user != null && (!user.IsActive || !user.EmailConfirmed))
            {
                // These messages say the account exists, so show them only after the
                // password is right. (Identity itself answers "not allowed" before it
                // checks the password.)
                if (await _userManager.IsLockedOutAsync(user)) return RedirectToPage("./Lockout");
                if (!await _userManager.CheckPasswordAsync(user, Input.Password))
                {
                    await _userManager.AccessFailedAsync(user); // still counts toward lockout
                    ModelState.AddModelError(string.Empty, "Invalid login attempt.");
                    return Page();
                }

                if (!user.IsActive)
                {
                    ModelState.AddModelError(string.Empty, "This account is deactivated. Contact the Transfer Service administrator.");
                    return Page();
                }

                // Right password, email not confirmed yet: point to the resend link.
                ModelState.AddModelError(string.Empty,
                    "Please confirm your email first. Use \"Resend email confirmation\" if the link didn't arrive.");
                return Page();
            }

            var result = await _signInManager.PasswordSignInAsync(
                user?.UserName ?? Input.Email.Trim(), Input.Password, Input.RememberMe, lockoutOnFailure: true);

            if (result.Succeeded)
            {
                user!.LastLoginAt = DateTime.UtcNow;
                await _userManager.UpdateAsync(user);
                return LocalRedirect(returnUrl);
            }

            if (result.IsLockedOut)
                return RedirectToPage("./Lockout");

            ModelState.AddModelError(string.Empty, "Invalid login attempt.");
            return Page();
        }
    }
}
