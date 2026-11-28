using System.ComponentModel.DataAnnotations;
using System.Text;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.UI.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;
using Microsoft.AspNetCore.WebUtilities;
using PropertyTransferManagement.Models;

namespace PropertyTransferManagement.Areas.Identity.Pages.Account
{
    /// <summary>Sends a new confirmation link to an unconfirmed account.</summary>
    [AllowAnonymous]
    public class ResendEmailConfirmationModel : PageModel
    {
        private readonly UserManager<ApplicationUser> _userManager;
        private readonly IEmailSender _emailSender;
        private readonly IWebHostEnvironment _env;
        private readonly ILogger<ResendEmailConfirmationModel> _logger;

        public ResendEmailConfirmationModel(UserManager<ApplicationUser> userManager, IEmailSender emailSender,
            IWebHostEnvironment env, ILogger<ResendEmailConfirmationModel> logger)
        {
            _userManager = userManager;
            _emailSender = emailSender;
            _env = env;
            _logger = logger;
        }

        [BindProperty, Required, EmailAddress]
        public string Email { get; set; } = string.Empty;

        public string? Message { get; private set; }

        public void OnGet() { }

        public async Task<IActionResult> OnPostAsync()
        {
            if (!ModelState.IsValid) return Page();

            // Same message whether or not the account exists, so the page
            // doesn't reveal which emails are registered.
            const string sent = "If that account exists and isn't confirmed yet, a new link has been sent.";
            var user = await _userManager.FindByEmailAsync(Email.Trim());
            if (user == null || user.EmailConfirmed)
            {
                Message = sent;
                return Page();
            }

            var code = await _userManager.GenerateEmailConfirmationTokenAsync(user);
            code = WebEncoders.Base64UrlEncode(Encoding.UTF8.GetBytes(code));
            var callbackUrl = Url.Page("/Account/ConfirmEmail", pageHandler: null,
                values: new { area = "Identity", userId = user.Id, code }, protocol: Request.Scheme)!;

            try
            {
                await _emailSender.SendEmailAsync(user.Email!, "Confirm your Transfer Service account",
                    $"Please confirm your account by <a href='{HtmlEncoder.Default.Encode(callbackUrl)}'>clicking here</a>.");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Confirmation email to {Email} could not be sent. Link: {Link}", user.Email, callbackUrl);
                if (_env.IsDevelopment())
                {
                    TempData["EmailFailed"] = true;
                    TempData["ConfirmLink"] = callbackUrl;
                    return RedirectToPage("./RegisterConfirmation", new { email = user.Email });
                }
                ModelState.AddModelError(string.Empty, "The email could not be sent. Please try again later.");
                return Page();
            }

            Message = sent;
            return Page();
        }
    }
}
