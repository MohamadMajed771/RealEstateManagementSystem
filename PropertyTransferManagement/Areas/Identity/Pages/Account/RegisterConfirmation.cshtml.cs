using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc.RazorPages;

namespace PropertyTransferManagement.Areas.Identity.Pages.Account
{
    /// <summary>"Check your email" page shown after registering.</summary>
    [AllowAnonymous]
    public class RegisterConfirmationModel : PageModel
    {
        public string? Email { get; private set; }

        public void OnGet(string? email) => Email = email;
    }
}
